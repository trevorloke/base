// Vancouver, the demo's first place (DEMO.md 3.9). It is staging's sample
// exactly: the same made-up people and opponents, the same four
// neighbourhoods and twenty streets, house numbers 9900 to 9999 that none
// of those streets has, and every pin in the roadway (lib/samplecast.js,
// where each name's check is recorded). Nobody and no address in it is
// real. The rules are British Columbia's local-election wording, as a
// sample: nothing here is legal advice.
import { sampleDataset } from '../../lib/samplecampaign.js';
import { AREAS, EVENTS, OPPONENTS, RESERVED } from '../../lib/samplecast.js';

// The four neighbourhoods together, [south, west, north, east].
const box = [
  Math.min(...AREAS.map((a) => a.box[0])), Math.min(...AREAS.map((a) => a.box[1])),
  Math.max(...AREAS.map((a) => a.box[2])), Math.max(...AREAS.map((a) => a.box[3])),
];

export default {
  key: 'vancouver',
  label: 'Vancouver',
  country: 'CA',
  region: 'BC',
  city: 'Vancouver',
  tz: 'America/Vancouver',
  currency: 'CAD',
  locale: 'en-CA',
  // The app's languages here: English only.
  languages: ['en'],
  slates: [{ code: 'council', label: 'City council' }],
  rules: { note: 'Sample rules, made up for the demo, not legal advice.' },
  map: { box },
  candidates: OPPONENTS.map((o) => ({ ...o })),
  // How many people a visitor's sample holds: enough that no screen is
  // empty, few enough that it is made in a few seconds.
  people: 200,
  // What the other kinds (server/demo/kinds/shape.js) put their sample on:
  // the four neighbourhoods, a corner in each where two of its streets
  // cross, and three made-up halls at made-up numbers (9900 to 9999).
  areas: AREAS,
  meet: {
    'Mount Pleasant': 'Main St at E 12th Ave',
    Kitsilano: 'W 4th Ave at Yew St',
    'Grandview-Woodland': 'Victoria Dr at Charles St',
    Sunset: 'Fraser St at E 49th Ave',
  },
  halls: [EVENTS[0].where, EVENTS[1].where, RESERVED.venue],
  // Its money is dollars: a kind's gifts as written (kinds/shape.js).
  giftScale: 1,
  // A political campaign's sample is staging's, exactly; another kind's
  // is its own flavour (kind.sample) on these streets.
  dataset(kind, n = this.people) { return sampleDataset(n, kind?.sample ? kind.sample(this) : null); },
};
