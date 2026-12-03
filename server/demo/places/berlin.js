// Berlin (DEMO.md 3.9): four real neighbourhoods and their real streets
// (streets/berlin.js, from OpenStreetMap), with made-up people, house numbers
// none of those streets has, and every pin in the roadway (citycast.js).
// The opponents, their electoral lists and the halls are made up. Phones
// are 030 23125 xxx, the Bundesnetzagentur's Berlin range kept for films
// and television. The app's words are English only today, so the sample
// is in English. The rules are a sample's, made up: nothing here is legal
// advice.
import data from './streets/berlin.js';
import { cityPlace, venue } from './citycast.js';

export const CAST = {
  key: 'berlin',
  label: 'Berlin',
  country: 'DE',
  region: 'BE',
  city: 'Berlin',
  tz: 'Europe/Berlin',
  currency: 'EUR',
  locale: 'de-DE',
  languages: ['en'],
  slates: [{ code: 'council', label: 'District council' }],
  firstNames: ['Lena', 'Jonas', 'Aylin', 'Felix', 'Mia', 'Can', 'Hannah', 'Lukas', 'Emma', 'Emre', 'Lea', 'Paul', 'Zeynep', 'Max',
    'Sophie', 'Tim', 'Leonie', 'Ben', 'Marie', 'Ali', 'Clara', 'Niklas', 'Nora', 'Elias', 'Ida', 'Jan', 'Selin', 'Moritz', 'Greta', 'Finn'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Ahrendtwald', 'Birkenfelser', 'Dornquist', 'Eichwaldner', 'Falkenroder', 'Grünhagel', 'Hollerbrink', 'Kesselmaur', 'Lindenwürf', 'Mohnbrecht',
    'Nesselgrund', 'Ottersfeldt', 'Quellenbrück', 'Rabenhuber', 'Schilfbeck', 'Tannwiesler', 'Ulmenrath', 'Weidenkorb', 'Zinnhagen', 'Brunnelsiek'],
  opponents: [
    { code: '4A', name: 'Wolkenstedt', label: 'Opposed — Liste Laternenufer / Henrike Wolkenstedt' },
    { code: '4B', name: 'Kranichsfeld', label: 'Opposed — Bündnis Reiherbrücke / Anselm Kranichsfeld' },
    { code: '4C', name: 'Tallwitz', label: 'Opposed — Kupferlinden Liste / Mareike Tallwitz' },
  ],
  phone: (k) => `030 23125 ${String(k % 1000).padStart(3, '0')}`,
  tags: ['volunteer', 'window poster', 'donor', 'newsletter', 'renter', 'small business'],
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    'Prenzlauer Berg': 'U-Bahnhof Eberswalder Straße',
    Kreuzberg: 'U-Bahnhof Kottbusser Tor',
    Neukölln: 'U-Bahnhof Hermannplatz',
    Charlottenburg: 'S-Bahnhof Savignyplatz',
  },
  gifts: [1000, 2500, 2500, 5000, 10000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // Berlin (UTC+1 in winter). A station is a place to meet, not a venue.
  shifts: [
    ['Door knocking: Prenzlauer Berg', 'U-Bahnhof Eberswalder Straße', 1, 17],
    ['Phone bank', 'Campaign office', 2, 17],
    ['Door knocking: Kreuzberg', 'U-Bahnhof Kottbusser Tor', 3, 17],
    ['Leaflet crew', 'Campaign office', 4, 9],
    ['Door knocking: Neukölln', 'U-Bahnhof Hermannplatz', 5, 10],
  ],
};

CAST.events = [
  {
    title: 'Spring fundraising dinner', type: 'gala', slug: 'spring-dinner', where: venue(data, 'Saal Kranichhof', 'Kastanienallee'),
    days: 12, hour: 18, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
    summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
    guests: 16, checkedIn: 0,
  },
  {
    title: 'Town hall: getting around Neukölln', type: 'town_hall', slug: 'neukoelln-town-hall', where: venue(data, 'Weserstraße Community Room', 'Weserstraße', 12),
    startsIn: -1, hours: 2.5, capacity: 80,
    summary: 'Questions and answers on buses, cycle lanes and pavements. Bring yours.',
    guests: 14, checkedIn: 8,
  },
];

export default cityPlace(CAST, data);
