// The kinds of organization the demo's chooser shows (DEMO.md 3.8), in
// order: the owner's three (8 December 2026). Every one listed is built and
// can be picked; nothing "coming soon" is shown.
//
// The union and the community organization are built too, but no longer on
// the chooser: their files and their tests stay, so either can be listed
// again by adding it to LISTED. A visitor cannot start one (offeredKind);
// a sample of one started before it came off keeps working until its 24
// hours end (kindOf, which demo/sandbox.js packOf reads).
//
// What each kind opens on (kind.start): People → Most connected
// (START), the desk's list of who knows the most people on the list, how
// many of them are supporters, and how many new people each brought in. It
// is the one screen that shows who knows whom and who brought whom
// together; each row opens the person's Knows and "Brought in by".
import political from './political.js';
import union from './union.js';
import nonprofit from './nonprofit.js';
import community from './community.js';
import fundraising from './fundraising.js';

export { START } from './shape.js';

const BUILT = { political, union, nonprofit, community, fundraising };
// key, label, and whether it is an early look at something client accounts
// don't have yet (preview).
const LISTED = [
  ['political', 'Election campaign', false],
  ['nonprofit', 'Nonprofit or advocacy group', false],
  ['fundraising', 'Fundraising campaign', false],
];
export const KINDS = LISTED.map(([key, label, preview]) => ({ key, label, preview, ready: Boolean(BUILT[key]) }));
// Any built kind, listed or not: what a sample that exists is.
export const kindOf = (key) => (Object.hasOwn(BUILT, String(key || '')) ? BUILT[String(key)] : null);
// A kind a visitor may start now: built and on the chooser.
export const offeredKind = (key) => (KINDS.some((k) => k.ready && k.key === String(key || '')) ? kindOf(key) : null);
