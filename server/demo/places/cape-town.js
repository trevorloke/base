// Cape Town (DEMO.md 3.9): four real suburbs and their real streets
// (data/cape-town.js, from OpenStreetMap), with made-up people, house
// numbers none of those streets has, and every pin in the roadway
// (castkit.js). An address reads "9912 Kloof Street, Gardens". The
// opponents, their groups and the halls are made up. Money is in rand.
// The rules are a sample's, made up: nothing here is legal advice.
import { cityPlace, numberedDoor, streetsOf } from './castkit.js';

export const CAST = {
  key: 'cape-town',
  label: 'Cape Town',
  country: 'ZA',
  region: 'WC',
  city: 'Cape Town',
  tz: 'Africa/Johannesburg',
  currency: 'ZAR',
  locale: 'en-ZA',
  slates: [{ code: 'council', label: 'City council ward' }],
  firstNames: ['Thabo', 'Lerato', 'Sipho', 'Naledi', 'Pieter', 'Anika', 'Ayesha', 'Liam', 'Zanele', 'Ruan', 'Amahle', 'Yusuf', 'Chloe', 'Kagiso', 'Lindiwe',
    'Johan', 'Fatima', 'Bongani', 'Megan', 'Tariq', 'Nomsa', 'Andile', 'Sarah', 'Riaan', 'Palesa', 'Ebrahim', 'Jessica', 'Lwazi', 'Nadia', 'Themba'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Fynbosworth', 'Proteadale', 'Kloofmere', 'Tafelholt', 'Rooibosvale', 'Seewindt', 'Klipvaren', 'Duinhaven', 'Sandveldt', 'Malmeskraal',
    'Bergwindale', 'Kaapmoor', 'Suikerbos', 'Valleispruit', 'Wolkenkloof', 'Strandveldt', 'Heuwelstroom', 'Kransholt', 'Doringvale', 'Moerbeivale'],
  opponents: [
    { code: '4A', name: 'Kloofmere', label: 'Opposed — Lantern Bay Ratepayers / Marietjie Kloofmere' },
    { code: '4B', name: 'Tafelholt', label: 'Opposed — Southeaster Civic Alliance / Sizwe Tafelholt' },
    { code: '4C', name: 'Seewindt', label: 'Opposed — Fynbos Row Independents / Charlotte Seewindt' },
  ],
  door: numberedDoor,
  tags: ['volunteer', 'poster', 'donor', 'newsletter', 'renter', 'small business'],
  // In cents: R100 to R1,000.
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    'Sea Point': 'Main Road at Regent Road',
    Gardens: 'Kloof Street at Hof Street',
    Observatory: 'Lower Main Road at Station Road',
    Woodstock: 'Woodstock station',
  },
  // The other kinds' gifts, written in cents, times this (kinds/shape.js).
  giftScale: 5,
  gifts: [10000, 25000, 25000, 50000, 100000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // Cape Town (UTC+2: 15:00 UTC is 5 pm). A corner is a place to meet.
  shifts: [
    ['Door knocking: Sea Point', 'Main Road at Regent Road', 1, 15],
    ['Phone bank', 'Campaign office', 2, 15],
    ['Door knocking: Gardens', 'Kloof Street at Hof Street', 3, 15],
    ['Leaflet crew', 'Campaign office', 4, 7],
    ['Door knocking: Observatory', 'Lower Main Road at Station Road', 5, 7],
  ],
  // The halls are made up; their numbers are the sample's own.
  events: (data) => [
    {
      title: 'Summer fundraising dinner', type: 'gala', slug: 'summer-dinner', where: `Proteaholm Hall, ${data.house[0] + 50} Kloof Street, Gardens`,
      days: 12, hour: 17, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
      summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
      guests: 16, checkedIn: 0,
    },
    {
      title: 'Town hall: getting around Observatory', type: 'town_hall', slug: 'observatory-town-hall', where: `Station Road Community Room, ${data.house[0] + 12} Station Road, Observatory`,
      startsIn: -1, hours: 2.5, capacity: 80,
      summary: 'Questions and answers on taxis, buses and pavements. Bring yours.',
      guests: 14, checkedIn: 8,
    },
  ],
};

export default cityPlace(CAST, await streetsOf('cape-town'));
