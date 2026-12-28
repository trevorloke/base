// English words for People (area `people`). So far only the newest: a
// list's use limits (server/ext/uselimits), said on People → Import, on a
// profile under More details and on Data
// (web/src/components/UseLimits.jsx). They go through t() so a later
// translation needs no rewrite. Not translated yet.
export default {
  // People → Import: the limits the list came with.
  'people.use.toggle': 'This list came with limits on its use',
  'people.use.hint': 'A voters list, or any list you agreed to use only one way? Tick this and its terms stay with every person it brings in.',
  'people.use.hintOn': 'Kept with this import and shown on each person it creates or adds to. Nothing is deleted for you: when the day comes, Data names the list and a manager deletes what it created.',
  'people.use.kind': 'What kind of list',
  'people.use.kind.votersList': 'A voters list',
  'people.use.kind.other': 'Another list with terms',
  'people.use.limit': 'What it may be used for',
  'people.use.limitExample': 'Only for the 2026 general local election',
  'people.use.until': 'Delete by (if its terms name a day)',
  'people.use.needLimit': 'Say what the list may be used for, or untick the box.',
  // A profile, under More details.
  'people.use.from': 'From a list with limits',
  'people.use.loading': 'Lists with limits: Loading…',
  'people.use.noSignal': 'Lists with limits: no signal',
  'people.use.down': 'Lists with limits: unavailable',
  'people.use.retry': 'Try again',
  'people.use.unnamed': 'A list imported {when}',
  'people.use.created': 'Created by this list',
  'people.use.filled': 'Details added by this list',
  'people.use.only': 'Use: {limit}',
  'people.use.by': 'Delete by {when}',
  'people.use.pastDue': 'Past its day: {when}',
  // Data: every list with limits.
  'people.use.title': 'Lists with limits on their use',
  'people.use.what': 'Each list a manager said came with terms, the earliest day first. A list past its day is marked: delete what it created under Imports, below.',
  'people.use.still': { one: '{n} person it created is still on file', other: '{n} people it created are still on file' },
  'people.use.stillFilled': { one: '{n} person it added details to', other: '{n} people it added details to' },
  'people.use.gone': 'Everyone it created has been deleted',
  'people.use.duePill': 'Past its day',
};
