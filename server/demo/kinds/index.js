// The kinds of organization the demo's chooser shows (DEMO.md 3.8), in
// order. A kind is ready when its sample is built (its file is here); the
// others are shown as "coming soon" and can't be picked. Never a sample
// that isn't there.
import political from './political.js';
import union from './union.js';
import nonprofit from './nonprofit.js';
import community from './community.js';

const BUILT = { political, union, nonprofit, community };
// key, label, and whether it is an early look at something client accounts
// don't have yet (preview).
const LISTED = [
  ['political', 'Political campaign', false],
  ['union', 'Union', false],
  ['nonprofit', 'Non-profit or advocacy group', false],
  ['community', 'Community organization', false],
  ['charity', 'Charity doorstep fundraising', true],
  ['business', 'Business', true],
];
export const KINDS = LISTED.map(([key, label, preview]) => ({ key, label, preview, ready: Boolean(BUILT[key]) }));
export const kindOf = (key) => (Object.hasOwn(BUILT, String(key || '')) ? BUILT[String(key)] : null);
