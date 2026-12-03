// Every word of the version line and its pages (components/Fineprint.jsx,
// pages/WhatsNewPage.jsx), in one file: when the app's words are wrapped
// for other languages, this is the one file to wrap. English for now.
// Which parts a line has is decided in shared/version.js (lineOf); these
// are only their words, and lineWords puts them in order
// (server/test/fineprint-words.test.js holds every state, written whole).
import { dateWords, idLabel } from '@base-win/shared/version';

export const LINE = {
  brand: 'base.win',
  // The demo has no word: its line is a client's (shared/version.js lineOf).
  place: { staging: 'Staging', local: 'Local' },
  version: (label, commit) => `Version ${label}${commit ? ` (${commit})` : ''}`,
  build: (commit) => `Build ${commit}`,
  notYet: 'Not yet released',
  // A note's day is the day it reached production; a day still to come is
  // never shown (shared/version.js lineOf).
  when: {
    released: 'Released',
    notYet: 'Not yet released',
  },
  // Since when this place has run this build (it is not released).
  since: (place) => (place === 'staging' ? 'On staging since' : 'Running here since'),
  whatChanged: 'What changed',
  upcoming: 'Upcoming changes',
  // The links' full names, for someone who hears them out of the line.
  whatChangedIn: (label) => `What changed in version ${label}`,
  whatChangedAll: 'What changed in each version',
  upcomingName: 'Upcoming changes, not yet released',
};

// The line in words, from its parts (shared/version.js lineOf):
//   parts  what follows "base.win", in order: { text }, or { text, date }
//          where a date ('yyyy-mm-dd') follows the words
//   link   { to, text, name } (name: its full name, read out), or null
//   text   the whole line as a person reads it, a dot between its parts
export const lineWords = (line) => {
  const parts = [];
  if (line.place) parts.push({ text: LINE.place[line.place] });
  if (line.version) parts.push({ text: LINE.version(line.version.label, line.version.commit) });
  else if (line.build) parts.push({ text: LINE.build(line.build) });
  if (line.link?.to === 'next') parts.push({ text: LINE.notYet });
  if (line.when) parts.push(line.when.date ? { text: LINE.when[line.when.kind], date: line.when.date } : { text: LINE.when[line.when.kind] });
  if (line.since) parts.push({ text: LINE.since(line.place), date: line.since });
  let link = null;
  if (line.link?.to === 'next') link = { to: '/whats-new/next', text: LINE.upcoming, name: LINE.upcomingName };
  else if (line.link) link = { to: `/whats-new/${line.link.id}`, text: LINE.whatChanged, name: LINE.whatChangedIn(idLabel(line.link.id)) };
  // Nothing known yet (a first open with no signal): the notes are in the build.
  else if (line.state === 'none') link = { to: '/whats-new', text: LINE.whatChanged, name: LINE.whatChangedAll };
  const text = [LINE.brand, ...parts.map((p) => (p.date ? `${p.text} ${dateWords(p.date)}` : p.text)), ...(link ? [link.text] : [])].join(' · ');
  return { parts, link, text };
};

export const PAGE = {
  back: 'Back',
  title: 'What changed',
  version: (label) => `Version ${label}`,
  // Under each note (shared/version.js noteDay): its day on a released
  // place; the bare day where it is not released; never a day to come.
  day: { released: 'Released', notYet: 'Not yet released' },
  kinds: { fix: 'Fixed', change: 'Changed', new: 'New' },
  off: 'Off until a manager turns it on',
  // What a note announces ahead: no day or week is claimed for it.
  next: 'Coming in a later release:',
  // Every note this build holds. On staging the newest may not be released
  // yet, so no link calls them "released".
  all: 'All versions',
  none: 'No release yet.',
  upcomingTitle: 'Upcoming changes',
  upcomingLead: 'Not yet released. These are here to try now and are in no release note yet.',
  loading: 'Loading…',
};
