// The demo's sample for a community organization (DEMO.md 3.8): a made-up
// neighbourhood association. Its people are residents and neighbours; its
// door visits are newsletter drops and welcome visits, its rating scale is
// how involved each neighbour is, its gifts are small donations, its events
// are a neighbourhood meeting and a block party, and its website carries a
// petition for a safe crossing. Every name in it is made up (lib/
// samplecast.js RESERVED, each searched before it was kept); the streets
// are the place's.
//
// Hidden here (areasOff):
//   signs  Lawn signs are an election's.
// Everything else stays.
import { RESERVED } from '../../lib/samplecast.js';
import { START, onClock, placeWords } from './shape.js';

export default {
  key: 'community',
  label: 'Community organization',
  name: 'Sample Community Association',
  manager: 'Sample Coordinator',
  start: START,
  areasOff: ['signs'],
  opponents: false,
  tryThis: [
    'You start on Most connected: who knows the most neighbours. Open one to see who they know and who they brought in.',
    'Open Map, pick a turf, and see which neighbours have been visited.',
    'Open People and look at one neighbour: their visits, their tags, how involved they are.',
    'Press “See what volunteers see” to walk a turf as a volunteer.',
    'Open Events, pick the neighbourhood meeting, and press “Open the door” to check a neighbour in.',
  ],
  sample(place, at) {
    const { area, meet } = placeWords(place);
    return onClock(place, {
      // A profile field every new campaign starts with, that only a
      // political campaign asks.
      fieldsOff: ['Interested in being a candidate'],
      people: {
        tags: ['resident', 'volunteer', 'block captain', 'newsletter', 'renter', 'small business'],
        ratings: ['1', '2', '2', '2', '3', '3', '3', '4'],
        giftRate: 0.06,
        gifts: [1000, 2000, 2500, 5000],
      },
      scale: { 1: 'Very involved', 2: 'Interested', 3: 'Maybe', 4: 'Not interested' },
      shifts: [
        [`Park clean-up: ${area(0)}`, meet(0), 1, 10],
        ['Welcome calls to new neighbours', 'Community office', 2, 18],
        [`Newsletter drop: ${area(1)}`, meet(1), 3, 10],
        ['Garden work party', `${RESERVED.school}, garden`, 4, 10],
        [`Newsletter drop: ${area(3)}`, meet(3), 5, 10],
      ],
      events: [
        {
          title: 'Neighbourhood meeting: the community garden', type: 'town_hall', slug: 'garden-meeting', where: RESERVED.church,
          startsIn: -1, hours: 2, capacity: 80,
          summary: 'Where the garden goes, who looks after it, and how to get a plot. Bring your questions.',
          guests: 14, checkedIn: 8,
        },
        {
          title: 'Block party', type: 'other', slug: 'block-party', where: `${RESERVED.school}, field`,
          days: 10, local: 14, hours: 4, capacity: 200,
          summary: 'Food, music and a chance to meet the neighbours. Everyone is welcome.',
          guests: 16, checkedIn: 0,
        },
      ],
      petitions: [{
        title: 'A safe crossing by the school', goal: 500,
        statement: `We ask the city for a marked crosswalk and a crossing guard at the corner by ${RESERVED.school}.`,
      }],
    }, at);
  },
};
