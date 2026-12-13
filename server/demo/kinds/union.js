// The demo's sample for a union (DEMO.md 3.8): a local organizing the
// warehouse of a made-up supply company, while it looks after the members
// it already has. Its people are workers and members at their homes: the
// organizers' house calls are its door visits, its rating scale is where
// each worker stands on signing a union card, and its events are a card
// signing night, an organizing committee training and a members' meeting
// on a first contract. Every name in it is made up (lib/samplecast.js
// RESERVED, each searched before it was kept); the streets are the place's.
//
// Hidden here (areasOff):
//   money  An organizing drive takes no donations, and the Donations screen
//          is a campaign's: contribution limits by slate and tax receipts.
//          Dues are not gifts, so none are made up as gifts either.
//   signs  Lawn signs are an election's.
// Map, People, Shifts, Outreach, Media, Events and the Website stay: a union
// walks turfs, calls its people, books shifts and holds meetings.
import { RESERVED } from '../../lib/samplecast.js';
import { START, onClock, placeWords } from './shape.js';

// The worksite being organized: a made-up company (RESERVED.business).
export const WORKSITE = RESERVED.business;

export default {
  key: 'union',
  label: 'Union',
  name: 'Sample Union',
  manager: 'Sample Organizer',
  start: START,
  areasOff: ['money', 'signs'],
  // No opponents on its rating scale: a union drive has none to name.
  opponents: false,
  tryThis: [
    'You start on Most connected: who knows the most workers. Open one to see who they know and who they brought in.',
    'Open Map, pick a turf, and see whose doors the house calls reached.',
    'Open People and look at one worker: their house calls, their tags, where they stand on the card.',
    'Press “See what volunteers see” to walk a turf as an organizer does.',
    'Open Events, pick the card signing night, and press “Open the door” to check a worker in.',
  ],
  sample(place, at) {
    const { area, meet, hall } = placeWords(place);
    return onClock(place, {
      // A profile field every new campaign starts with, that only a
      // political campaign asks.
      fieldsOff: ['Interested in being a candidate'],
      people: {
        tags: ['member', 'organizing committee', 'shop steward', 'day shift', 'night shift', 'newsletter'],
        ratings: ['1', '1', '1', '2', '2', '3', '3', '4'],
        giftRate: 0,
        gifts: [0],
      },
      scale: { 1: 'Signed a card', 2: 'Leaning yes', 3: 'Undecided', 4: 'Against' },
      shifts: [
        [`House calls: ${area(0)}`, meet(0), 1, 18],
        ['Phone bank: card follow-ups', 'Union hall', 2, 18],
        ['Leaflets at the warehouse gate', `${WORKSITE}, warehouse gate`, 3, 6],
        [`House calls: ${area(2)}`, meet(2), 4, 11],
        [`House calls: ${area(3)}`, meet(3), 5, 11],
      ],
      events: [
        {
          title: 'Card signing night', type: 'other', slug: 'card-signing-night', where: hall(2),
          startsIn: -1, hours: 3, capacity: 60,
          summary: `Workers at ${WORKSITE} meet the organizing committee, ask their questions, and sign a union card.`,
          guests: 14, checkedIn: 8,
        },
        {
          title: 'Organizing committee training', type: 'training', slug: 'organizing-committee-training', where: 'Union hall',
          days: 6, local: 18, hours: 2, capacity: 30,
          summary: 'How to have a one-on-one conversation, answer the hard questions, and log a house call on your phone.',
          guests: 10, checkedIn: 0,
        },
        {
          title: 'Members’ meeting: our first contract', type: 'town_hall', slug: 'first-contract-meeting', where: hall(1),
          days: 12, local: 19, hours: 2, capacity: 120,
          summary: 'Wages, schedules, safety on the floor: what members want in a first contract. Bring yours.',
          guests: 16, checkedIn: 0,
        },
      ],
    }, at);
  },
};
