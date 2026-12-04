// The demo's sample for a non-profit or advocacy group (DEMO.md 3.8): a
// made-up group asking the city for a shade tree on every block. Its people
// are supporters, donors and volunteers; its door visits are a petition
// canvass, its rating scale is how much each supporter is with the group,
// its gifts are supporters' donations, and its website carries the
// petition. Everything in it is made up; the streets are the place's.
//
// Hidden here (areasOff):
//   signs  Lawn signs are an election's.
// Everything else stays: an advocacy group canvasses, raises money, holds
// events and runs its website.
import { onClock, placeWords } from './shape.js';

export default {
  key: 'nonprofit',
  label: 'Non-profit or advocacy group',
  name: 'Sample Advocacy Group',
  manager: 'Sample Director',
  start: '/admin/',
  areasOff: ['signs'],
  opponents: false,
  tryThis: [
    'Open Map, pick a turf, and see where the petition canvass has been.',
    'Open People and look at one supporter: their visits, their gifts, their tags.',
    'Open Donations and see who has given and who still needs a thank-you.',
    'Press “See what volunteers see” to walk a turf as a canvasser.',
    'Open Events, pick the volunteer briefing, and press “Open the door” to check a volunteer in.',
  ],
  sample(place, at) {
    const { area, meet, hall } = placeWords(place);
    return onClock(place, {
      // A profile field every new campaign starts with, that only a
      // political campaign asks.
      fieldsOff: ['Interested in being a candidate'],
      people: {
        tags: ['supporter', 'monthly donor', 'volunteer', 'newsletter', 'event host', 'petition signer'],
        ratings: ['1', '1', '2', '2', '2', '3', '3', '4'],
        giftRate: 0.14,
        gifts: [1000, 2500, 2500, 5000, 10000],
      },
      scale: { 1: 'Strong supporter', 2: 'Supporter', 3: 'Not sure yet', 4: 'Not interested' },
      shifts: [
        [`Petition canvass: ${area(0)}`, meet(0), 1, 18],
        ['Thank-you calls to donors', 'Our office', 2, 18],
        [`Petition canvass: ${area(1)}`, meet(1), 3, 11],
        [`Tree watering crew: ${area(2)}`, meet(2), 4, 9],
        [`Petition canvass: ${area(3)}`, meet(3), 5, 11],
      ],
      events: [
        {
          title: 'Supporter evening', type: 'fundraiser', slug: 'supporter-evening', where: hall(0),
          days: 12, local: 19, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
          summary: 'An evening with the people who give, sign and volunteer, and a look at the year ahead.',
          guests: 16, checkedIn: 0,
        },
        {
          title: 'Volunteer briefing: the petition canvass', type: 'training', slug: 'volunteer-briefing', where: hall(1),
          startsIn: -1, hours: 2, capacity: 60,
          summary: 'How to talk about the petition at the door, and how to log each visit on your phone.',
          guests: 14, checkedIn: 8,
        },
      ],
      petitions: [{
        title: 'Shade on every block', goal: 2000,
        statement: 'We ask the city to plant, and water for three years, a shade tree on every residential block.',
      }],
    }, at);
  },
};
