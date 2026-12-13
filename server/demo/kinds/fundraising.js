// The demo's sample for a fundraising campaign (DEMO.md 3.8): a made-up
// group raising money to open a community kitchen. Its people are donors,
// supporters and volunteers; its gifts go back two years, with monthly
// donors, lapsed donors and donors still to thank; a few people are
// major-gift prospects, each with a next step and somebody who knows them;
// its campaign chair has call time set up for those prospects; and its
// website asks for a gift on its Donate page and for names on a sign-up.
// Everything in it is made up; the streets are the place's.
//
// Built only from what the app has (the owner's rule, 8 December 2026):
// gifts once and monthly (gift.log), donor tiers (monthly or one-time, from
// those gifts), Stewardship's lapsed donors, thank-yous and next steps,
// tags, who knows whom (relationship.add), call time (a phone bank for the
// person in a seat, ext/candidates), the website's Donate page and a
// sign-up (a petition with no goal). No fundraising page with a goal or a
// running total, no pages of a supporter's own, no tax receipts: none of
// those is built, so none is shown or made to look built. Its gifts get no
// receipt at all (taxReceipts: false, lib/samplecampaign.js): a receipt is
// an election's contribution receipt.
//
// Hidden here (areasOff):
//   signs  Lawn signs are an election's.
import { START, WAYS_TO_HELP, onClock, placeWords } from './shape.js';

// What a gift pays for, on the website and in the desk.
const WEBSITE = Object.freeze({
  headline: 'A kitchen where the neighbourhood cooks and eats together',
  text: 'We are raising the money to open a community kitchen: ovens and a cold room, cooking classes, and a hot meal for anyone who needs one. This is a sample: everything on this website is made up.',
  intro: 'What a gift pays for.',
  positions: [
    { icon: 'home', title: 'A kitchen anyone can use', body: 'Ovens, a cold room and long tables, open to every neighbour.' },
    { icon: 'people', title: 'Cooking classes', body: 'Evening classes for families, taught by volunteers.' },
    { icon: 'leaf', title: 'A hot meal', body: 'A free meal three nights a week, cooked with local food.' },
  ],
  post: {
    title: 'Thank you to our first monthly donors',
    excerpt: 'A gift every month lets us plan the kitchen with confidence. Here is what yours does.',
    body: 'A gift every month lets us plan: the ovens, the classes and the meals. Thank you to everyone who has started one.\n\nWant to help in another way? Pick a shift on the Volunteer page.',
  },
  donate: {
    intro: 'A gift once or every month pays for the kitchen’s ovens, its classes and the meals it serves.',
    note: {
      title: 'Where your gift goes',
      body: 'Every gift goes to the kitchen. This is a sample website made up for the base.win demo: no money is taken here.',
    },
  },
  roles: WAYS_TO_HELP,
});

export default {
  key: 'fundraising',
  label: 'Fundraising campaign',
  name: 'Sample Kitchen Fund',
  manager: 'Sample Development Director',
  start: START,
  areasOff: ['signs'],
  opponents: false,
  tryThis: [
    'You start on Most connected: who knows the most donors. Open one to see who they know and who they brought in.',
    'Open People, filter by the tag “major gift prospect”, and open one: their next step and who knows them.',
    'Open Donations and see this year’s donors, the lapsed ones, and who still needs a thank-you.',
    'Press “See what volunteers see” to walk a turf as a volunteer.',
    'Open Website and look at the Donate page and the sign-up.',
  ],
  sample(place, at) {
    const { area, meet, hall } = placeWords(place);
    const scale = place.giftScale || 1;
    return onClock(place, {
      // A profile field every new campaign starts with, that only a
      // political campaign asks.
      fieldsOff: ['Interested in being a candidate'],
      taxReceipts: false,
      people: {
        tags: ['supporter', 'volunteer', 'newsletter', 'event host', 'board member', 'local business'],
        ratings: ['1', '1', '2', '2', '2', '3', '3', '4'],
        giftRate: 0.3,
        gifts: [2500, 5000, 5000, 10000, 25000, 50000],
      },
      scale: { 1: 'Ready to give', 2: 'Interested', 3: 'Not sure yet', 4: 'Not now' },
      shifts: [
        ['Thank-you calls to donors', 'Our office', 1, 18],
        [`Neighbour sign-ups: ${area(0)}`, meet(0), 2, 11],
        ['Envelopes for the spring appeal', 'Our office', 3, 10],
        [`Neighbour sign-ups: ${area(1)}`, meet(1), 4, 11],
        ['Thank-you calls to monthly donors', 'Our office', 5, 18],
      ],
      events: [
        {
          title: 'Donor thank-you evening', type: 'fundraiser', slug: 'donor-thank-you-evening', where: hall(0),
          days: 12, local: 19, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
          summary: 'An evening for the people who give: dinner cooked by our volunteers, and a look at the kitchen’s plans.',
          guests: 16, checkedIn: 0,
        },
        {
          title: 'Volunteer briefing: thank-you calls', type: 'training', slug: 'volunteer-briefing', where: hall(1),
          startsIn: -1, hours: 2, capacity: 60,
          summary: 'How to call a donor to say thank you, and how to log each call on your phone.',
          guests: 14, checkedIn: 8,
        },
      ],
      // The website's sign-up: names, no goal and no running total.
      petitions: [{
        title: 'Count me in for the community kitchen',
        statement: 'Add your name to hear when the kitchen opens, and how you can help.',
      }],
      website: WEBSITE,
      // A few people with the most to give: tagged, each with a next step
      // and a supporter who knows them (lib/samplecampaign.js fillProspects).
      prospects: {
        tag: 'major gift prospect',
        n: 6,
        steps: [
          'Coffee with the board chair to talk about a larger gift',
          'Tour of the kitchen site, then the ask',
          'Send the kitchen plan, then call',
          'Invite to the donor thank-you evening',
          'Thank-you call, then ask about giving monthly',
        ],
        notes: ['Board chair’s neighbour', 'Worked together for years', 'Met at the spring appeal', 'Their kids are friends'],
      },
      // Call time for the campaign chair: a phone bank of the prospects and
      // the biggest donors, in the chair's seat.
      callTime: { office: 'Campaign chair', bank: 'Call time: major-gift prospects', ask: 50000 * scale },
    }, at);
  },
};
