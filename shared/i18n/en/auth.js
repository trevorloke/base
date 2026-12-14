// English words for the signed-out screens (area `auth`). So far: the
// Reset screen (web/src/pages/Reset.jsx) when the link is an account's
// first, for someone who has never had a password here (a workspace made at
// base.win/start; the server says so, server/routes/auth.js /reset/check).
// They go through t() so a later translation needs no rewrite. Not
// translated yet.
export default {
  // ── A first password ──
  'auth.first.title': 'Choose your password',
  'auth.first.save': 'Save and continue',
  'auth.first.hint': 'Use at least 8 characters. A password manager can make and keep one for you.',
  // Once it is saved: there was no password to change, and no other
  // device to sign out.
  'auth.first.done': 'Password saved. You’re signed in.',
};
