// The demo's sample for an election campaign (DEMO.md 3.8): what a visitor
// who picks "Election campaign" is given (its key stays 'political', so
// samples and counts made before the rename still read). Everything in it
// is made up. The people, the opponents, the turfs and the shifts come from the place
// (server/demo/places/); this file says what the kind adds: its name on the
// chooser, where the visitor lands, and a few things to try.
import { START } from './shape.js';

export default {
  key: 'political',
  label: 'Election campaign',
  // What the sample is called (the place's name is added: "Sample Campaign").
  name: 'Sample Campaign',
  manager: 'Sample Manager',
  // Where the manager's view opens: who knows whom (kinds/index.js).
  start: START,
  // Desk areas hidden in this kind's sample: none.
  areasOff: [],
  tryThis: [
    'You start on Most connected: who knows the most people. Open one to see who they know and who they brought in.',
    'Open Map, pick a turf, and see who has been visited.',
    'Open Shifts and see who is signed up this week.',
    'Press “See what volunteers see” to walk a turf as a volunteer.',
    'Open Events, pick the town hall, and press “Open the door” to check a guest in.',
  ],
};
