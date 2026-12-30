// What the command bar (CommandBar.jsx) offers, and how it ranks it — pure
// (no React, no browser), so the server's tests check it too
// (server/test/commandbar.test.js).
//
//   commandsFor(me, nav) → { actions, screens } this person may open
//   rank(items, query)   → the items matching every word typed, best first
//   quickFor(me, nav, brief) → Today's "Go to": at most six everyday places
import { hasFeature } from '../brand.js';
import { eventsOn, t as eventsT } from '../events-words.js';
import { t as st } from '../search-words.js';

// The same rule as Shell's hasArea: the areas the server gave, else a desk
// role's usual ones; managers have every area. A screen a role may not open
// (App.jsx's guards) isn't offered — and the server refuses its data anyway.
const isDesk = (me) => Boolean(me?.role) && me.role !== 'volunteer';
const areasOf = (me) => (Array.isArray(me?.areas) ? me.areas : (isDesk(me) ? ['people', 'map', 'shifts', 'money', 'signs', 'outreach', 'data'] : []));
export const allowed = (me, item) => {
  if (item.manager && me?.role !== 'manager') return false;
  if (item.roles && !item.roles.includes(me?.role)) return false;
  if (item.desk && !isDesk(me)) return false;
  // Google sign-in on here and this person hasn't linked theirs (/auth/me).
  if (item.google && !(me?.google?.on && !me.google.linked)) return false;
  // Shifts in Google Calendar is on here (GET /api/gcal's available, which
  // the bar reads when it opens).
  if (item.gcal && !me?.gcal) return false;
  // Something only some campaigns have (the membership form): the sign-in
  // says which (me.org.features).
  if (item.feature && !hasFeature(me, item.feature)) return false;
  // Events, once a manager has turned them on (Team → Settings).
  if (item.events && !eventsOn(me)) return false;
  // Every area an entry needs (a report needs Data and its own area too).
  const need = item.areas || (item.area ? [item.area] : []);
  return need.every((a) => me?.role === 'manager' || areasOf(me).includes(a));
};

// An entry's words, read when asked for (never when this file loads), so
// they follow the language: its label under key, its search words under
// the same name in search.words. word() / wordsOf(): another area's words.
export const worded = (i) => ({
  ...i,
  label: i.word ? i.word() : st(i.key),
  words: i.wordsOf ? i.wordsOf() : st(i.key.replace('search.go.', 'search.words.')),
});

// Jobs, in the words of the buttons they press.
export const ACTIONS = [
  { key: 'search.go.addPerson', to: '/people?new=1', area: 'people', desk: true },
  { key: 'search.go.logAGift', to: '/money?new=1', area: 'money' },
  { key: 'search.go.enterAMembershipForm', to: '/people/membership-form', area: 'money', desk: true, feature: 'membership' },
  { key: 'search.go.drawATurf', to: '/map?draw=1', area: 'map', desk: true },
  { key: 'search.go.newShift', to: '/shifts?add=1', area: 'shifts', desk: true },
  { key: 'search.go.writeAnEmail', to: '/outreach/email?new=1', area: 'outreach', desk: true },
  { key: 'search.go.writeAText', to: '/outreach/texting?new=1', area: 'outreach', desk: true },
  { key: 'search.go.writeALetter', to: '/letters/new', desk: true },
  { word: () => eventsT('events.new.open'), to: '/gatherings?new=1', area: 'events', desk: true, events: true, wordsOf: () => eventsT('events.new.searchWords') },
  { key: 'search.go.linkGoogleAccount', to: '/profile', google: true },
];

// Screens past the tab bar (the tabs themselves come from the Shell's nav,
// so a new tab — the Website — is offered by itself).
export const SCREENS = [
  { key: 'search.go.calls', to: '/calls' },
  // Gated as their screens' data is (/api/turfs: Map; /api/banks: People).
  { key: 'search.go.turfsAndWalkLists', to: '/turfs', area: 'map' },
  { key: 'search.go.textInbox', to: '/inbox' },
  { key: 'search.go.phoneBanks', to: '/banks', area: 'people', desk: true },
  { key: 'search.go.myPeople', to: '/my-people' },
  { key: 'search.go.volunteers', to: '/shifts/volunteers', desk: true },
  { key: 'search.go.importPeople', to: '/people/import', area: 'people', desk: true },
  { key: 'search.go.importExport', to: '/data', area: 'data' },
  { key: 'search.go.lists', to: '/lists', area: 'people' },
  { key: 'search.go.reports', to: '/reports', area: 'data' },
  // Quick reports (Reports.jsx): the sheet needs Map alone; the others Data and their own area, as the server asks.
  { key: 'search.go.printAWalkingList', to: '/reports/walk', area: 'map', desk: true },
  { key: 'search.go.donorsReport', to: '/reports/quick/donors', areas: ['data', 'money'], desk: true },
  { key: 'search.go.interestedInBeingACandidate', to: '/reports/quick/running', areas: ['data', 'people'], desk: true },
  { key: 'search.go.fieldByTurf', to: '/field-report', area: 'data' },
  { key: 'search.go.duplicates', to: '/people/duplicates', desk: true },
  { key: 'search.go.mostConnected', to: '/people/connected', area: 'people' },
  { key: 'search.go.lettersAndOpEds', to: '/media/letters', area: 'media', desk: true },
  { key: 'search.go.outlets', to: '/media/outlets', area: 'media', desk: true },
  { key: 'search.go.requestsFromTheDoors', to: '/requests', area: 'people' },
  { key: 'search.go.getOutTheVote', to: '/voted', area: 'people' },
  { key: 'search.go.passes', to: '/passes', area: 'map' },
  { key: 'search.go.receipts', to: '/money/receipts', area: 'money' },
  // Never the word "gift" here: typed, the bar lists screens before jobs, and "gift" + Enter must stay Log a gift.
  // The financial agent's people bring a file in (Donations → More offers it to them alone).
  { key: 'search.go.importDonations', to: '/money/import', area: 'money', roles: ['manager', 'treasurer'] },
  { key: 'search.go.stewardship', to: '/money/stewardship', area: 'money' },
  { key: 'search.go.ladders', to: '/ladders', area: 'outreach' },
  // Never "email" or "newsletter" here: typed, the bar lists screens before jobs, and "newsletter" + Enter must stay Write an email.
  { key: 'search.go.templates', to: '/outreach/templates', area: 'outreach', desk: true },
  { key: 'search.go.followUps', to: '/follow-ups', area: 'outreach' },
  { key: 'search.go.surveys', to: '/surveys', area: 'outreach' },
  { key: 'search.go.scripts', to: '/scripts', area: 'outreach' },
  { key: 'search.go.textingSettings', to: '/inbox/settings', area: 'outreach' },
  { key: 'search.go.members', to: '/settings', hint: 'Settings', area: 'admin', manager: true },
  { key: 'search.go.teams', to: '/settings/teams', hint: 'Settings', area: 'admin', manager: true },
  { key: 'search.go.permissions', to: '/settings/permissions', hint: 'Settings', area: 'admin', manager: true },
  { key: 'search.go.services', to: '/settings/services', hint: 'Settings', area: 'admin', manager: true },
  { key: 'search.go.campaignName', to: '/settings/campaign', hint: 'Settings', area: 'admin', manager: true },
  { key: 'search.go.brand', to: '/settings/brand', hint: 'Settings', area: 'admin', manager: true },
  { key: 'search.go.profileFields', to: '/people/fields', area: 'admin', manager: true },
  { key: 'search.go.ratingScale', to: '/rating-scale', area: 'admin', manager: true },
  { key: 'search.go.yourProfile', to: '/profile' },
  // The group calendar (pages/Calendar.jsx), everyone's own.
  { key: 'search.go.calendar', to: '/calendar' },
  { key: 'search.go.shiftsInGoogleCalendar', to: '/profile#gcal', gcal: true },
  { key: 'search.go.pathToWin', to: '/path-to-win', area: 'data' },
  { key: 'search.go.city', to: '/city', area: 'data' },
  { key: 'search.go.crews', to: '/crews', area: 'shifts', desk: true },
  { key: 'search.go.stakeholders', to: '/stakeholders', area: 'outreach', desk: true },
  { key: 'search.go.ask', to: '/ask', area: 'data', desk: true },
  { key: 'search.go.activity', to: '/activity', manager: true },
  { key: 'search.go.mainstreeting', to: '/mainstreet', area: 'people', desk: true },
  // The writer's own letters and the campaign's replies (Letters.jsx), for anyone.
  { key: 'search.go.yourLetters', to: '/letters' },
  // The website in Punjabi and Chinese (Website → Languages): Website
  // translations' (site_words), which whoever has the Website has too. For
  // someone with that area alone it is their Translations tab (Shell.jsx).
  { key: 'search.go.websiteLanguages', to: '/website/languages', area: 'site_words' },
  { key: 'search.go.voterGuide', to: '/website/guide', area: 'site', desk: true },
];

// Today's "Go to" (desk): the places used every day, in this order, each
// under its SCREENS label and gate (one source for both). An entry with no
// SCREENS entry needs its own label, or it is skipped (so "Print a walking
// list" shows only where Reports has it). when(brief): shown only then.
export const QUICK = [
  { to: '/reports' },
  { to: '/reports/walk' },
  { to: '/lists' },
  { to: '/banks' },
  { to: '/path-to-win' },
  { to: '/voted' },
  { to: '/letters', key: 'search.go.yourLetters', when: (b) => Boolean(b?.letters?.has) },
];
export const QUICK_MAX = 6;

// At most six this person may open, that are not already one of their
// tabs (nav), and whose brief test (if any) holds. A place shown because of
// the brief ("Your letters") keeps its tile: the last everyday place gives
// way to it (the search still finds that one), in QUICK's order.
export function quickFor(me, nav = [], brief = {}) {
  const tabs = new Set(nav.map((n) => n.to));
  const pass = [];
  for (const q of QUICK) {
    const screen = SCREENS.find((s) => s.to === q.to);
    const item = screen ? { ...screen, ...q, key: q.key || screen.key } : q;
    if (!item.key || !allowed(me, item) || tabs.has(item.to)) continue;
    if (item.when && !item.when(brief || {})) continue;
    pass.push(item);
  }
  const kept = Math.max(0, QUICK_MAX - pass.filter((i) => i.when).length);
  let everyday = 0;
  return pass
    .filter((i) => i.when || everyday++ < kept)
    .slice(0, QUICK_MAX)
    .map((i) => ({ label: st(i.key), to: i.to }));
}

// What this person may open and do. nav: the tabs the Shell shows them
// (already their areas), first among the screens.
export function commandsFor(me, nav = []) {
  const tabs = nav.map((n) => ({ label: n.label, to: n.to, words: n.words || '' }));
  const seen = new Set(tabs.map((t) => t.to));
  const screens = [...tabs, ...SCREENS.filter((s) => allowed(me, s) && !seen.has(s.to)).map(worded)]
    .map((s) => ({ ...s, kind: 'screen', key: `screen:${s.to}` }));
  const actions = ACTIONS.filter((a) => allowed(me, a)).map(worded).map((a) => ({ ...a, kind: 'action', key: `action:${a.to}` }));
  return { actions, screens };
}

// Lower case, no accents, single spaces: "Café  Éxample" → "cafe example".
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Every word typed must be found; the label counts most, its start most of all.
export const scoreItem = (item, query) => {
  const q = fold(query);
  if (!q) return 1;
  const label = fold(item.label);
  const rest = fold(`${item.hint || ''} ${item.words || ''}`);
  let score = 0;
  for (const w of q.split(' ')) {
    const at = label.indexOf(w);
    if (label.startsWith(w)) score += 100;
    else if (at > 0 && label[at - 1] === ' ') score += 80;
    else if (at >= 0) score += 50;
    else if (rest.split(' ').some((r) => r.startsWith(w))) score += 30;
    else if (rest.includes(w)) score += 10;
    else return 0;
  }
  if (label === q) score += 50;
  return score;
};

export const rank = (items, query) => items
  .map((it, i) => ({ it, i, s: scoreItem(it, query) }))
  .filter((x) => x.s > 0)
  .sort((a, b) => b.s - a.s || a.i - b.i)
  .map((x) => x.it);
