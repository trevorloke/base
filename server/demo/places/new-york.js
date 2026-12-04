// New York (DEMO.md 3.9): four real neighbourhoods and their real streets
// (streets/new-york.js, from OpenStreetMap), with made-up people, house
// numbers none of those streets has, and every pin in the roadway
// (citycast.js). The opponents, their elector organizations and the halls
// are made up. Phones are 212-555-01xx, the range kept for fiction. The
// rules are a sample's, made up: nothing here is legal advice.
import data from './streets/new-york.js';
import { cityPlace, venue } from './citycast.js';

export const CAST = {
  key: 'new-york',
  label: 'New York',
  country: 'US',
  region: 'NY',
  city: 'New York',
  tz: 'America/New_York',
  currency: 'USD',
  locale: 'en-US',
  languages: ['en'],
  slates: [{ code: 'council', label: 'City council' }],
  firstNames: ['Avery', 'Jordan', 'Mei', 'Darnell', 'Sofia', 'Malik', 'Priya', 'Lucas', 'Keisha', 'Owen', 'Rosa', 'Diego', 'Amara', 'Eli',
    'Yuki', 'Nadia', 'Marcus', 'Elena', 'Kwame', 'Talia', 'Rohan', 'Chloe', 'Tariq', 'Naomi', 'Sam', 'Leila', 'Joon', 'Maya', 'Isaac', 'Ines'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Bayvanter', 'Cobbleridge', 'Delancroft', 'Ferrowind', 'Gansevale', 'Hollisbrook', 'Ironwhistle', 'Kestervane', 'Lenoxmere', 'Morrowpike',
    'Novacelli', 'Orchardine', 'Pratacorte', 'Quillabee', 'Rivenstone', 'Sandoverly', 'Tamberlyne', 'Vellacourt', 'Whitbrayne', 'Yarrowick'],
  opponents: [
    { code: '4A', name: 'Corvantis', label: 'Opposed — Lamplight Ferry Civic Club / Juno Corvantis' },
    { code: '4B', name: 'Pellwright', label: 'Opposed — Hollow Pier Neighbors League / Abner Pellwright' },
    { code: '4C', name: 'Marquessa', label: 'Opposed — Copper Gull Alliance / Dahlia Marquessa' },
  ],
  phone: (k) => `212-555-01${String(k % 100).padStart(2, '0')}`,
  tags: ['volunteer', 'lawn sign', 'donor', 'newsletter', 'renter', 'small business'],
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    'East Village': 'Avenue A at East 9th Street',
    'Upper West Side': 'Columbus Avenue at West 86th Street',
    'Park Slope': 'Union Street at 7th Avenue',
    Harlem: 'Malcolm X Boulevard at West 125th Street',
  },
  gifts: [2500, 5000, 5000, 10000, 25000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // New York (UTC-5 in winter). A corner is a place to meet, not a venue.
  shifts: [
    ['Door knocking: East Village', 'Avenue A at East 9th Street', 1, 23],
    ['Phone bank', 'Campaign office', 2, 23],
    ['Door knocking: Upper West Side', 'Columbus Avenue at West 86th Street', 3, 23],
    ['Sign crew', 'Campaign office', 4, 15],
    ['Door knocking: Park Slope', 'Union Street at 7th Avenue', 5, 16],
  ],
};

CAST.events = [
  {
    title: 'Spring gala dinner', type: 'gala', slug: 'spring-gala-dinner', where: venue(data, 'Tinwhistle Hall', 'Columbus Avenue'),
    days: 12, hour: 23, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
    summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
    guests: 16, checkedIn: 0,
  },
  {
    title: 'Town hall: getting around downtown', type: 'town_hall', slug: 'downtown-town-hall', where: venue(data, 'East 10th Street Community Room', 'East 10th Street', 12),
    startsIn: -1, hours: 2.5, capacity: 80,
    summary: 'Questions and answers on buses, bike lanes and sidewalks. Bring yours.',
    guests: 14, checkedIn: 8,
  },
];

export default cityPlace(CAST, data);
