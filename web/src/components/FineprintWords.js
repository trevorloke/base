// Every word of the version line and its pages (components/Fineprint.jsx,
// pages/WhatsNewPage.jsx), in one file: when the app's words are wrapped
// for other languages, this is the one file to wrap. English for now.
// Which parts a line has is decided in shared/version.js (lineOf); these
// are only their words.
export const LINE = {
  brand: 'base.win',
  place: { staging: 'Staging', demo: 'Demo', local: 'Local' },
  version: (label, commit) => `Version ${label}${commit ? ` (${commit})` : ''}`,
  build: (commit) => `Build ${commit}`,
  buildNewer: (commit, label) => `${commit ? `Build ${commit}, newer` : 'Newer'} than version ${label}`,
  notYet: 'Not yet released',
  when: {
    updated: () => 'Updated',
    due: () => 'Not yet released: release day',
    day: () => 'Release day',
    since: (place) => (place === 'staging' ? 'On staging since' : 'Running here since'),
  },
  whatChanged: 'What changed',
  upcoming: 'Upcoming changes',
  // The links' full names, for someone who hears them out of the line.
  whatChangedIn: (label) => `What changed in version ${label}`,
  whatChangedAll: 'What changed in each version',
  upcomingName: 'Upcoming changes, not yet released',
};

export const PAGE = {
  back: 'Back',
  title: 'What changed',
  version: (label) => `Version ${label}`,
  kinds: { fix: 'Fixed', change: 'Changed', new: 'New' },
  off: 'Off until a manager turns it on',
  next: 'Next week:',
  all: 'All versions',
  none: 'No release yet.',
  upcomingTitle: 'Upcoming changes',
  upcomingLead: 'Not yet released. These are here to try now and are in no release note yet.',
  released: 'Released versions',
  loading: 'Loading…',
};
