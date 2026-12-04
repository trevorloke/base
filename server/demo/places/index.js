// The places the demo's chooser shows: exactly these eleven cities, in this
// order (the owner's decision, 1 December 2026). A place is ready when its
// sample is built (its file is here). The others are shown as "coming
// soon" and can't be picked: the demo never pretends a sample exists.
import vancouver from './vancouver.js';
import newYork from './new-york.js';
import london from './london.js';
import paris from './paris.js';
import berlin from './berlin.js';
import tokyo from './tokyo.js';
import mumbai from './mumbai.js';
import capeTown from './cape-town.js';

// Tokyo, Mumbai and Cape Town are null until their street maps are made
// (castkit.js streetsOf; scripts/demo-streets.mjs): until then they are
// listed, not built.
const BUILT = Object.fromEntries(Object.entries({
  vancouver, 'new-york': newYork, london, paris, berlin, tokyo, mumbai, 'cape-town': capeTown,
}).filter(([, place]) => place));
const LISTED = [
  ['vancouver', 'Vancouver'], ['new-york', 'New York'], ['london', 'London'], ['paris', 'Paris'], ['berlin', 'Berlin'], ['tokyo', 'Tokyo'],
  ['mumbai', 'Mumbai'], ['cape-town', 'Cape Town'], ['brisbane', 'Brisbane'], ['auckland', 'Auckland'], ['rio-de-janeiro', 'Rio de Janeiro'],
];
export const PLACES = LISTED.map(([key, label]) => ({ key, label, ready: Boolean(BUILT[key]) }));
export const placeOf = (key) => (Object.hasOwn(BUILT, String(key || '')) ? BUILT[String(key)] : null);
