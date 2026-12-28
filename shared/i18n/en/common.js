// English words for the app's frame (area `common`): the tabs, the account
// menu, the offline strip and the sign-out question (web/src/Shell.jsx).
// They go through t(). The tab arrays in Shell.jsx keep their English label
// beside the key, which other files read.
export default {
  // ── The tabs ──
  'common.nav.today': 'Today',
  'common.nav.map': 'Map',
  'common.nav.people': 'People',
  'common.nav.shifts': 'Shifts',
  'common.nav.money': 'Donations',
  'common.nav.signs': 'Signs',
  'common.nav.outreach': 'Outreach',
  'common.nav.media': 'Media',
  'common.nav.website': 'Website',
  'common.nav.translations': 'Translations',
  'common.nav.calls': 'Calls',
  'common.nav.more': 'More',
  'common.nav.morePlaces': 'More places',
  'common.nav.main': 'Main',
  'common.nav.mainMobile': 'Main (mobile)',
  'common.nav.newReplies': { one: '{n} new reply', other: '{n} new replies' },
  'common.loading': 'Loading…',

  // ── The account menu ──
  'common.account.name': 'Account — {name}',
  'common.account.candidate': 'Candidate',
  'common.account.field': '{role} · field',
  'common.account.profile': 'Your profile',
  'common.account.admin': 'Admin ↗',
  'common.account.fieldApp': 'Field app ↗',
  'common.account.settings': 'Settings',
  'common.account.scale': 'Rating scale',
  'common.account.signOut': 'Sign out',
  'common.account.signingOut': 'Signing out…',
  'common.account.stay': 'Stay',

  // ── Signing out with things not sent ──
  'common.left.unsent': '{n} not sent yet',
  'common.left.letters': { one: '{n} letter not sent', other: '{n} letters not sent' },
  'common.left.names': { one: '{n} name not sent', other: '{n} names not sent' },
  'common.left.deleteAsk': { one: 'Sign out and delete it?', other: 'Sign out and delete them?' },
  'common.left.anyway': 'Sign out anyway?',
  'common.signOut.needsSignal': 'Sign out needs signal — try again when you’re back online',
  'common.signOut.failed': 'Couldn’t sign out — check your signal and try again',

  // ── The offline strip ──
  'common.offline.word': 'Offline',
  'common.offline.saves': 'Offline — field work saves on {device}',
  'common.offline.kept': '{why} · from {time}',
  'common.offline.sent': '✓ {n} sent',
  'common.offline.saved': '{n} saved on {device}',
  'common.offline.refused': '{n} refused',
  'common.offline.later': 'Sends when you’re back online',
  'common.offline.sending': 'Sending…',
  'common.offline.sendNow': 'Send now',
  'common.offline.dismiss': 'Dismiss',
  'common.offline.leftOut': { one: '{n} answer not saved — question changed', other: '{n} answers not saved — question changed' },
  'common.offline.leftOutWho': '{who} · {line}',

  // ── The map on Today (components/MapWindow.jsx) ──
  'common.map.title': 'Map',
  'common.map.show': 'Show the map',
  'common.map.loading': 'Loading the map…',
  'common.map.lists': { one: '{count} walk list', other: '{count} walk lists' },
  'common.map.asOf': '{lists} · as of {time}',
  'common.map.older': '{lists} · an older copy',
  'common.map.none': 'No walk lists yet',
  'common.unavailable': 'Unavailable',
  'common.again': 'Try again',

  // ── A new build, and a screen that didn't load ──
  'common.version.ready': 'A new version is ready',
  'common.reload': 'Reload',
  'common.screen.failed': 'This screen didn’t load',

  // ── No signal before the app has opened ──
  'common.waiting.title': 'Waiting for signal',
  'common.waiting.body': 'Opens by itself when you’re back online.',
};
