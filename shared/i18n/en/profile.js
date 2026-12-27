// English words for Your profile and the sign-in pieces it sets up (area
// `profile`). So far only the newest: passkeys, their card on Your profile
// and "Sign in with a passkey" on the sign-in page
// (web/src/components/Passkeys.jsx). They go through t() so a later
// translation needs no rewrite. Not translated yet.
export default {
  // Sign in: one button under the password form.
  'profile.passkey.signIn': 'Sign in with a passkey',
  'profile.passkey.signingIn': 'Waiting for your device…',
  'profile.passkey.cancelled': 'No passkey was used. Try again, or sign in with your email and password.',
  // Your profile: the card.
  'profile.passkey.title': 'Passkeys',
  'profile.passkey.what': 'Sign in with your phone or laptop’s own lock (your face, a fingerprint or its PIN). No password, no code.',
  'profile.passkey.none': 'No passkeys yet.',
  'profile.passkey.added': 'Added {when}',
  'profile.passkey.used': 'Last used {when}',
  'profile.passkey.add': 'Add a passkey',
  'profile.passkey.adding': 'Waiting for your device…',
  'profile.passkey.confirm': 'To add one, type your password again.',
  'profile.passkey.confirmCode': 'To add one, type your password and the newest code from your authenticator app.',
  'profile.passkey.password': 'Password',
  'profile.passkey.code': 'Code from your app',
  'profile.passkey.name': 'Name it (so you know which device it is)',
  'profile.passkey.defaultName': 'Passkey',
  'profile.passkey.cancel': 'Cancel',
  'profile.passkey.remove': 'Remove',
  'profile.passkey.removeLabel': 'Remove {name}',
  'profile.passkey.removed': 'Removed. That device can’t sign in with it any more.',
  'profile.passkey.done': 'Passkey added. Next time, choose “Sign in with a passkey”.',
  'profile.passkey.needsSignal': 'Passkeys need signal',
};
