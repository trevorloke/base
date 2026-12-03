// Tokyo (DEMO.md 3.9): four real districts and real streets through them
// (data/tokyo.js, from OpenStreetMap), with made-up people and addresses
// none of those districts has, every pin in the roadway (castkit.js).
// An address in Tokyo is a numbered block of a district, not a number on a
// street; the app's English writes it romanised, chome first:
// "9-14-3 Kitazawa, Setagaya" (chome 9, block 14, building 3). No district
// here has a chome 9 (Kitazawa has five, by Setagaya ward's own list; the
// script that made the map counts each one's in OpenStreetMap and stops if
// one has). The opponents, their groups and the halls are made up. Money is
// in yen, shown with no decimals. The rules are a sample's, made up:
// nothing here is legal advice.
import { cityPlace, streetsOf } from './castkit.js';

// The house number the app keeps is the whole "chome-block-building", and
// the street is the district and its ward: a walk list then groups a
// district's doors together, as a canvasser walks them. The pin is a point
// of the district's streets that depends only on the block and building.
const door = (data) => (r, street, area) => {
  const block = 1 + Math.floor(r() * 30);
  const building = 1 + Math.floor(r() * 20);
  const house = `${data.chome}-${block}-${building}`;
  return { house_number: house, address: `${house} ${area.name}, ${area.ward}`, f: ((block - 1) * 20 + (building - 1)) / 600 };
};

export const CAST = {
  key: 'tokyo',
  label: 'Tokyo',
  country: 'JP',
  region: '13',
  city: 'Tokyo',
  tz: 'Asia/Tokyo',
  currency: 'JPY',
  locale: 'en-JP',
  slates: [{ code: 'council', label: 'Ward assembly' }],
  firstNames: ['Haruto', 'Yui', 'Sota', 'Aoi', 'Ren', 'Hina', 'Yuto', 'Mio', 'Kaito', 'Sakura', 'Riku', 'Mei', 'Takumi', 'Rin', 'Kenji',
    'Emi', 'Daiki', 'Nanami', 'Shota', 'Ayaka', 'Hiroshi', 'Keiko', 'Naoki', 'Yuna', 'Kota', 'Saki', 'Tomo', 'Akari', 'Jun', 'Mai'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Amagumozaka', 'Hoshiburone', 'Kumonagare', 'Tsukishiroi', 'Kazaminemura', 'Sorahibiki', 'Mizukageura', 'Nijimatsuba', 'Kiriyumehara', 'Tokinagisa',
    'Ameshirabe', 'Hanayugure', 'Kozuemori', 'Shiokazeya', 'Yukibotaru', 'Asatsuyugi', 'Hibarigane', 'Komorebizawa', 'Uminekoda', 'Fuyusuzume'],
  opponents: [
    { code: '4A', name: 'Hoshiburone', label: 'Opposed — Lantern Lane Residents’ Network / Saeko Hoshiburone' },
    { code: '4B', name: 'Kumonagare', label: 'Opposed — Paper Crane Civic Group / Tetsuo Kumonagare' },
    { code: '4C', name: 'Sorahibiki', label: 'Opposed — Ginkgo Row Independents / Michiru Sorahibiki' },
  ],
  door,
  tags: ['volunteer', 'poster', 'donor', 'newsletter', 'renter', 'small business'],
  // In hundredths of a yen, as all money is kept: ¥3,000 to ¥30,000.
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    Kitazawa: 'Shimo-Kitazawa station, east exit',
    'Koenji-minami': 'Koenji station, south exit',
    Yanaka: 'Sendagi station, exit 1',
    Ebisu: 'Ebisu station, west exit',
  },
  // The other kinds' gifts, written in cents, times this (kinds/shape.js).
  giftScale: 100,
  gifts: [300000, 500000, 500000, 1000000, 3000000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // Tokyo (UTC+9: 09:00 UTC is 6 pm). A station exit is a place to meet.
  shifts: [
    ['Door knocking: Kitazawa', 'Shimo-Kitazawa station, east exit', 1, 9],
    ['Phone bank', 'Campaign office', 2, 9],
    ['Door knocking: Yanaka', 'Sendagi station, exit 1', 3, 9],
    ['Leaflet crew', 'Campaign office', 4, 1],
    ['Door knocking: Koenji-minami', 'Koenji station, south exit', 5, 1],
  ],
  // The halls are made up; their addresses use the sample's own chome.
  events: (data) => [
    {
      title: 'Year-end supporters’ dinner', type: 'gala', slug: 'supporters-dinner', where: `Kingyo Hall, ${data.chome}-2-1 Ebisu, Shibuya`,
      days: 12, hour: 9, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
      summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
      guests: 16, checkedIn: 0,
    },
    {
      title: 'Town hall: getting around Setagaya', type: 'town_hall', slug: 'setagaya-town-hall', where: `Kitazawa Community Room, ${data.chome}-5-3 Kitazawa, Setagaya`,
      startsIn: -1, hours: 2.5, capacity: 80,
      summary: 'Questions and answers on buses, bike parking and pavements. Bring yours.',
      guests: 14, checkedIn: 8,
    },
  ],
};

export default cityPlace(CAST, await streetsOf('tokyo'));
