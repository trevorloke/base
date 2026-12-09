// What a kind's sample needs from its place, and the kind's own times put
// on the place's clock. A kind (union.js, nonprofit.js, community.js) says
// what its organization does; the place (server/demo/places/) says where:
// its neighbourhoods, a corner in each to meet at, and its made-up halls.
//
// A kind's shifts are [title, where, days from now, hour on the place's
// clock]; its events say { days, local } (or startsIn, hours from now, for
// one on today). Both are turned here into what lib/samplecampaign.js
// fillCampaign takes: UTC hours.
//
// A place gives, beside its dataset():
//   areas  [{ name }]                its neighbourhoods, in order (the turfs)
//   meet   { [area name]: corner }   a street corner in each, to meet at
//   halls  [hall, hall, hall]        three made-up halls with made-up numbers
//   tz                               its clock
import { VOLUNTEER_ROLES } from '@base-win/shared/canvass';
import { now } from '../../lib/clock.js';

// Where every kind's sample opens for its manager (kind.start): the desk's
// People → Most connected, who knows whom and who brought whom in
// (web/src/pages/PeopleConnected.jsx). kinds/index.js says why this screen.
export const START = '/admin/people/connected';

// The ways to help a kind's website offers on its volunteer forms
// (website.roles), from the app's own list (shared/canvass.js): every one
// but those at a voting place or beside a candidate, which are an
// election's, and the election-season words (runner, mainstreeting, zone
// house captain, burmashave).
const ELECTION_ROLES = ['scrutineer', 'poll_greeter', 'runner', 'mainstreeting', 'zone_house_captain', 'burmashave', 'candidate_aide'];
export const WAYS_TO_HELP = Object.freeze(VOLUNTEER_ROLES.filter((r) => !ELECTION_ROLES.includes(r.code)).map((r) => r.label));

// The place's clock's offset from UTC, in whole hours, at `at`.
export const offsetHours = (tz, at = now()) => {
  const d = new Date(at);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((local - Math.floor(d.getTime() / 60_000) * 60_000) / 3_600_000);
};
// An hour on the place's clock as a UTC hour (0 to 23).
export const utcHour = (tz, local, at = now()) => (((local - offsetHours(tz, at)) % 24) + 24) % 24;

// The place's words, by position: area(i) is the i-th neighbourhood's name,
// meet(i) its corner, hall(i) the i-th hall.
export const placeWords = (place) => {
  const areas = place.areas.map((a) => a.name);
  return {
    area: (i) => areas[i % areas.length],
    meet: (i) => place.meet[areas[i % areas.length]],
    hall: (i) => place.halls[i % place.halls.length],
  };
};

// A kind's flavour on its place: shifts and events on the place's clock.
export const onClock = (place, { shifts = [], events = [], ...rest }, at = now()) => ({
  ...rest,
  opponents: [],
  shifts: shifts.map(([title, where, days, local]) => [title, where, days, utcHour(place.tz, local, at)]),
  events: events.map(({ local, ...e }) => (e.startsIn != null ? e : { ...e, hour: utcHour(place.tz, local, at) })),
});

// A kind's flavour as the dataset lib/samplecampaign.js fillCampaign takes,
// on a city's own areas and people (server/demo/places/citycast.js and
// castkit.js; Vancouver's goes through sampleDataset, the same shape).
export const flavouredDataset = (flavour, { areas, people }) => ({
  opponents: flavour.opponents || [],
  areas,
  people,
  shifts: flavour.shifts,
  events: flavour.events || [],
  ...(flavour.scale ? { scale: flavour.scale } : {}),
  ...(flavour.petitions?.length ? { petitions: flavour.petitions } : {}),
  ...(flavour.fieldsOff?.length ? { fieldsOff: flavour.fieldsOff } : {}),
  ...flavourExtras(flavour),
});

// What a kind may add beyond its people, shifts and events (each read by
// lib/samplecampaign.js fillCampaign): its website's words, its major-gift
// prospects, its call time, and whether its gifts get no receipt.
export const flavourExtras = (flavour) => ({
  ...(flavour.website ? { website: flavour.website } : {}),
  ...(flavour.prospects ? { prospects: flavour.prospects } : {}),
  ...(flavour.callTime ? { callTime: flavour.callTime } : {}),
  ...(flavour.taxReceipts === false ? { taxReceipts: false } : {}),
});

// A kind's gifts are written in the hundredths of a dollar-sized currency;
// a place whose money is smaller (yen, rupees, rand) scales them
// (place.giftScale), so a gift reads as an ordinary one there.
export const scaledPeople = (people, scale = 1) => (people && scale !== 1
  ? { ...people, gifts: people.gifts.map((g) => g * scale) }
  : people);
