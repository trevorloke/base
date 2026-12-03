// London (DEMO.md 3.9): four real neighbourhoods and their real streets
// (streets/london.js, from OpenStreetMap), with made-up people, house numbers
// none of those streets has, and every pin in the roadway (citycast.js).
// The opponents, their elector organizations and the halls are made up.
// Phones are 020 7946 0xxx, Ofcom's range kept for drama. The rules are a
// sample's, made up: nothing here is legal advice.
import data from './streets/london.js';
import { cityPlace, venue } from './citycast.js';

export const CAST = {
  key: 'london',
  label: 'London',
  country: 'GB',
  region: 'ENG',
  city: 'London',
  tz: 'Europe/London',
  currency: 'GBP',
  locale: 'en-GB',
  languages: ['en'],
  slates: [{ code: 'council', label: 'Borough council' }],
  firstNames: ['Oliver', 'Amelia', 'Priya', 'Kwame', 'Sophie', 'Harry', 'Aisha', 'Tom', 'Grace', 'Ravi', 'Chloe', 'Femi', 'Isla', 'Callum',
    'Zara', 'Jack', 'Nadia', 'Rhys', 'Hana', 'Leo', 'Imogen', 'Tariq', 'Ellie', 'Joe', 'Mei', 'Ruby', 'Sam', 'Yusuf', 'Freya', 'Ben'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Ambleworth', 'Barrowcliffe', 'Candlewick', 'Elderwick', 'Fernhallow', 'Gorsebury', 'Hartlebrook', 'Inkpenny', 'Juniperwell', 'Kingsmarrow',
    'Linnetfield', 'Mossbarrow', 'Oakhallow', 'Pebblewick', 'Quintwell', 'Rushmarrow', 'Teaselby', 'Umberwick', 'Wychmarrow', 'Yewcombe'],
  opponents: [
    { code: '4A', name: 'Thornquill', label: 'Opposed — Lantern Wharf Residents / Ottilie Thornquill' },
    { code: '4B', name: 'Ravensby', label: 'Opposed — Kettle Bridge Alliance / Barnaby Ravensby' },
    { code: '4C', name: 'Fairlop-Vane', label: 'Opposed — Copperlane Independents / Marisol Fairlop-Vane' },
  ],
  phone: (k) => `020 7946 0${String(k % 1000).padStart(3, '0')}`,
  tags: ['volunteer', 'window poster', 'donor', 'newsletter', 'renter', 'small business'],
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    Islington: 'Outside Highbury & Islington station',
    Brixton: 'Outside Brixton station',
    Hackney: 'Outside Hackney Central station',
    'Camden Town': 'Outside Camden Town station',
  },
  gifts: [1000, 2500, 2500, 5000, 10000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // London (UTC in winter). A station is a place to meet, not a venue.
  shifts: [
    ['Door knocking: Islington', 'Outside Highbury & Islington station', 1, 18],
    ['Phone bank', 'Campaign office', 2, 18],
    ['Door knocking: Brixton', 'Outside Brixton station', 3, 18],
    ['Leaflet crew', 'Campaign office', 4, 10],
    ['Door knocking: Camden Town', 'Outside Camden Town station', 5, 11],
  ],
};

CAST.events = [
  {
    title: 'Spring fundraising dinner', type: 'gala', slug: 'spring-dinner', where: venue(data, 'Larkmoor Rooms', 'Camden Road'),
    days: 12, hour: 19, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
    summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
    guests: 16, checkedIn: 0,
  },
  {
    title: 'Town hall: getting around Brixton', type: 'town_hall', slug: 'brixton-town-hall', where: venue(data, 'Acre Lane Community Room', 'Acre Lane', 12),
    startsIn: -1, hours: 2.5, capacity: 80,
    summary: 'Questions and answers on buses, cycle lanes and pavements. Bring yours.',
    guests: 14, checkedIn: 8,
  },
];

export default cityPlace(CAST, data);
