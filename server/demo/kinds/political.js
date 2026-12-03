// The demo's sample for a political campaign (DEMO.md 3.8): what a visitor
// who picks "Political campaign" is given. Everything in it is made up.
// The people, the opponents, the turfs and the shifts come from the place
// (server/demo/places/); this file says what the kind adds: its name on the
// chooser, where the visitor lands, and a few things to try.
export default {
  key: 'political',
  label: 'Political campaign',
  // What the sample is called (the place's name is added: "Sample Campaign").
  name: 'Sample Campaign',
  manager: 'Sample Manager',
  // Where the manager's view opens: the desk's dashboard.
  start: '/admin/',
  // Desk areas hidden in this kind's sample: none.
  areasOff: [],
  tryThis: [
    'Open Map, pick a turf, and see who has been visited.',
    'Open People and look at one person: their visits, their gifts, their tags.',
    'Open Shifts and see who is signed up this week.',
    'Press “See what volunteers see” to walk a turf as a volunteer.',
    'Open Events, pick the town hall, and press “Open the door” to check a guest in.',
  ],
};
