// The places the demo's chooser shows: exactly these eleven cities, in this
// order (the owner's decision, 1 December 2026). A place is ready when its
// sample is built (its file is here). The others are shown as "coming
// soon" and can't be picked: the demo never pretends a sample exists.
import vancouver from './vancouver.js';

const BUILT = { vancouver };
const LISTED = [
  ['vancouver', 'Vancouver'], ['new-york', 'New York'], ['london', 'London'], ['paris', 'Paris'], ['berlin', 'Berlin'], ['tokyo', 'Tokyo'],
  ['mumbai', 'Mumbai'], ['cape-town', 'Cape Town'], ['brisbane', 'Brisbane'], ['auckland', 'Auckland'], ['rio-de-janeiro', 'Rio de Janeiro'],
];
export const PLACES = LISTED.map(([key, label]) => ({ key, label, ready: Boolean(BUILT[key]) }));
export const placeOf = (key) => (Object.hasOwn(BUILT, String(key || '')) ? BUILT[String(key)] : null);
