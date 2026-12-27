// English words for the app's own languages (area `settings`): the picker on
// a member's profile (web/src/components/LanguageCard.jsx) and Settings →
// Languages, where a manager reads the words base.win ships, approves them
// and switches a language on (web/src/components/AppLanguages.jsx,
// server/ext/langreview). They go through t().
//
// Plain words: a language is "approved" by the campaign and "switched on"
// for its members; nobody "enables a locale".
export default {
  // ── A member's own choice (Profile) ──
  'settings.language.title': 'Language',
  'settings.language.what': 'Read base.win in another language. Words not translated yet stay in English.',
  'settings.language.label': 'Read the app in',
  'settings.language.switching': 'Switching…',
  'settings.language.failed': 'That language couldn’t be loaded. The app is still in English.',

  // ── Settings → Languages (a manager) ──
  'settings.languages.tab': 'Languages',
  'settings.languages.help': 'base.win drafts the app’s words in other languages. Nobody on your campaign sees them until a manager has read and approved them. Then switch the language on, and each member picks it on their profile.',
  'settings.languages.none': 'No other language has words yet.',
  'settings.languages.loading': 'Loading…',
  'settings.languages.failed': 'The languages couldn’t be loaded. Try again.',
  'settings.languages.words': { one: '{n} of {total} word translated', other: '{n} of {total} words translated' },
  'settings.languages.notApproved': 'Not approved',
  'settings.languages.approved': 'Approved',
  'settings.languages.waiting': { one: '{n} word changed since you approved', other: '{n} words changed since you approved' },
  'settings.languages.on': 'On',
  'settings.languages.off': 'Off',
  'settings.languages.read': 'Read the words',
  'settings.languages.hide': 'Hide the words',
  'settings.languages.approve': 'Approve these words',
  'settings.languages.approveAgain': 'Approve the changed words',
  'settings.languages.confirm': 'I’ve read these words, or someone fluent has for me',
  'settings.languages.switchOn': 'Switch on for members',
  'settings.languages.switchOff': 'Switch off',
  'settings.languages.withdraw': 'Withdraw approval',
  'settings.languages.saidApproved': 'Approved. Switch it on when you’re ready.',
  'settings.languages.saidOn': '{language} is on. Members pick it on their profile.',
  'settings.languages.saidOff': '{language} is off. Everyone reads English.',
  'settings.languages.saidWithdrawn': 'Approval withdrawn. Everyone reads English.',
  'settings.languages.english': 'English',
  'settings.languages.theirs': 'In {language}',
  'settings.languages.rtl': 'Written right to left',
};
