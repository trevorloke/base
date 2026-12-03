// Mumbai (DEMO.md 3.9): four real neighbourhoods and their real roads
// (data/mumbai.js, from OpenStreetMap), with made-up people, house numbers
// none of those roads has, and every pin in the roadway (castkit.js). An
// address reads as the app's English writes one: "9912 Hill Road, Bandra
// West". The opponents, their groups and the halls are made up. Money is in
// rupees, grouped in lakhs. The rules are a sample's, made up: nothing here
// is legal advice.
import { cityPlace, numberedDoor, streetsOf } from './castkit.js';

export const CAST = {
  key: 'mumbai',
  label: 'Mumbai',
  country: 'IN',
  region: 'MH',
  city: 'Mumbai',
  tz: 'Asia/Kolkata',
  currency: 'INR',
  locale: 'en-IN',
  slates: [{ code: 'council', label: 'Municipal ward' }],
  firstNames: ['Aarav', 'Ananya', 'Vihaan', 'Diya', 'Kabir', 'Isha', 'Arjun', 'Meera', 'Rohan', 'Priya', 'Zoya', 'Aditya', 'Sana', 'Neel', 'Kavya',
    'Farhan', 'Tara', 'Ishaan', 'Riya', 'Yusuf', 'Nikhil', 'Pooja', 'Dev', 'Asha', 'Imran', 'Leela', 'Sahil', 'Nisha', 'Varun', 'Anjali'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Neelbagkar', 'Suryanagre', 'Kanakvelkar', 'Pavankhindi', 'Amrutvelli', 'Sagarkunjwala', 'Taraghatge', 'Vanshvalkar', 'Mograbaugkar', 'Chandravelkar',
    'Kesarbaugwala', 'Jhumkiwadi', 'Lotuskhindi', 'Moonbagkar', 'Palashwadikar', 'Ratnakhopde', 'Sitarvalkar', 'Tulsibaugwala', 'Varshavelkar', 'Zarinagre'],
  opponents: [
    { code: '4A', name: 'Suryanagre', label: 'Opposed — Lantern Quay Citizens’ Forum / Malati Suryanagre' },
    { code: '4B', name: 'Kanakvelkar', label: 'Opposed — Monsoon Bridge Alliance / Harish Kanakvelkar' },
    { code: '4C', name: 'Pavankhindi', label: 'Opposed — Seawall Civic League / Rukhsana Pavankhindi' },
  ],
  door: numberedDoor,
  tags: ['volunteer', 'banner', 'donor', 'newsletter', 'tenant', 'small business'],
  // In paise: ₹500 to ₹5,000.
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    'Bandra West': 'Bandra station, west side',
    'Dadar West': 'Dadar station, west side',
    Colaba: 'Colaba Causeway at Arthur Bunder Road',
    'Andheri West': 'Andheri station, west side',
  },
  // The other kinds' gifts, written in cents, times this (kinds/shape.js).
  giftScale: 20,
  gifts: [50000, 100000, 100000, 250000, 500000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // Mumbai (UTC+5:30: 13:00 UTC is 6:30 pm). A station is a place to meet.
  shifts: [
    ['Door knocking: Bandra West', 'Bandra station, west side', 1, 13],
    ['Phone bank', 'Campaign office', 2, 13],
    ['Door knocking: Dadar West', 'Dadar station, west side', 3, 13],
    ['Leaflet crew', 'Campaign office', 4, 4],
    ['Door knocking: Colaba', 'Colaba Causeway at Arthur Bunder Road', 5, 4],
  ],
  // The halls are made up; their numbers are the sample's own.
  events: (data) => [
    {
      title: 'Monsoon fundraising dinner', type: 'gala', slug: 'fundraising-dinner', where: `Gulmohar Hall, ${data.house[0] + 50} Hill Road, Bandra West`,
      days: 12, hour: 14, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
      summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
      guests: 16, checkedIn: 0,
    },
    {
      title: 'Town hall: getting around Dadar', type: 'town_hall', slug: 'dadar-town-hall', where: `Ranade Road Community Room, ${data.house[0] + 12} Ranade Road, Dadar West`,
      startsIn: -1, hours: 2.5, capacity: 80,
      summary: 'Questions and answers on buses, footpaths and local trains. Bring yours.',
      guests: 14, checkedIn: 8,
    },
  ],
};

export default cityPlace(CAST, await streetsOf('mumbai'));
