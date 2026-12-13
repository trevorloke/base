// English words for the demo (area `demo`): the chooser at /try
// (web/src/pages/DemoStart.jsx), the bar at the top of a sample
// (web/src/components/DemoBar.jsx), its invitation to book a call, and the
// sample map's corner note (web/src/components/SampleGrid.js). They go
// through t() (web/src/demo.js) so a later translation needs no rewrite.
// Not translated yet.
//
// The notice is the server's own sentence too (server/routes/demo.js
// NOTICE); server/test/demo-web.test.js holds them the same.
export default {
  // ── The kinds of organization, in the chooser's order ──
  'demo.kind.political': 'Election campaign',
  'demo.kind.nonprofit': 'Nonprofit or advocacy group',
  'demo.kind.fundraising': 'Fundraising campaign',
  // Built, and off the chooser: the bar of a sample of one started before
  // it came off still names it.
  'demo.kind.union': 'Union',
  'demo.kind.community': 'Community organization',

  // ── The eleven cities, in the owner's order ──
  'demo.place.vancouver': 'Vancouver',
  'demo.place.new-york': 'New York',
  'demo.place.london': 'London',
  'demo.place.paris': 'Paris',
  'demo.place.berlin': 'Berlin',
  'demo.place.tokyo': 'Tokyo',
  'demo.place.mumbai': 'Mumbai',
  'demo.place.cape-town': 'Cape Town',
  'demo.place.brisbane': 'Brisbane',
  'demo.place.auckland': 'Auckland',
  'demo.place.rio-de-janeiro': 'Rio de Janeiro',

  // ── The chooser (/try) ──
  'demo.try.title': 'See base.win with a sample',
  'demo.try.lead': 'Pick a kind of organization and a city. You get a private sample to click through: who knows whom first, then the rest of the desk and what volunteers see.',
  'demo.try.kindQuestion': '1. What kind of organization?',
  'demo.try.placeQuestion': '2. Where?',
  'demo.try.earlyLook': 'Early look',
  'demo.try.earlyLookNote': 'An early look: client accounts don’t have this yet.',
  'demo.try.comingSoon': 'Coming soon',
  'demo.try.readyNow': 'Ready now: {list}.',
  'demo.try.kindsSoon': { one: 'One more kind is coming soon.', other: '{n} more kinds are coming soon.' },
  'demo.try.placesSoon': { one: 'One more city is coming soon.', other: '{n} more cities are coming soon.' },
  'demo.try.open': 'Open my sample',
  'demo.try.opening': 'Setting up your sample: {kind} in {place}…',
  'demo.try.held': 'You have a sample open. Opening a new one deletes it.',
  'demo.try.confirm': 'This deletes your open sample.',
  'demo.try.confirmOpen': 'Open a new one',
  'demo.try.confirmKeep': 'Keep mine',
  'demo.try.backToMine': 'Back to my sample',
  'demo.try.ended': 'Your sample ended. Start a new one?',
  'demo.try.startNew': 'Start a new one',
  'demo.try.endedTitle': 'Your sample ended · base.win',
  'demo.try.notice': 'Everything here is made up, and only you can see your changes. It’s all deleted 24 hours after you start. Please don’t enter real people’s information. Nothing is ever sent from the demo.',
  'demo.try.noDemo': 'There is no demo on this server.',
  'demo.try.signIn': 'Go to sign in',
  'demo.try.loadFailed': 'The choices didn’t load.',
  'demo.try.again': 'Try again',
  'demo.try.failed': 'That didn’t work. Try again?',
  'demo.try.loading': 'Loading…',
  'demo.try.talk': 'Questions? Write to {email}.',

  // ── The label on every screen of the demo (Shell.jsx, AuthPage.jsx) ──
  'demo.label': 'Demo · made-up data',

  // ── Settings → Services and Today's "Needs you", on the demo ──
  'demo.services.off': 'Connections are off in the demo: nothing is sent from here, and no outside service is connected.',
  'demo.services.offShort': 'Email and texting are off in the demo',

  // ── Online giving, on the demo (Donations, Website) ──
  'demo.giving.state': 'off in the demo',
  'demo.giving.tile': 'Off in the demo',
  'demo.giving.note': 'This is the demo: online giving is not connected here. The sample website’s Donate form says so, and takes no payment.',

  // ── The bar at the top of a sample ──
  'demo.bar.name': 'Demo',
  'demo.bar.label': 'Sample · {kind} · {place} (made up)',
  'demo.bar.endsHours': { one: 'Ends in {n} hour', other: 'Ends in {n} hours' },
  'demo.bar.endsMinutes': { one: 'Ends in {n} minute', other: 'Ends in {n} minutes' },
  'demo.bar.ended': 'Ended',
  'demo.bar.asVolunteer': 'See what volunteers see',
  'demo.bar.asManager': 'Back to the manager’s view',
  'demo.bar.switching': 'Opening…',
  'demo.bar.change': 'Change',
  'demo.bar.book': 'Book a call',
  'demo.bar.bookName': 'Book a call (opens in a new tab)',
  'demo.bar.tryThis': 'Try this',
  'demo.bar.failed': 'That didn’t work. Try again?',

  // ── The invitation to book a call: once a visit ──
  'demo.invite.title': 'Want to see it with your own organization?',
  'demo.invite.body': 'Book a call and we’ll walk you through how base.win would work for you.',
  'demo.invite.book': 'Book a call',
  'demo.invite.later': 'Not now',

  // ── The sample map ──
  'demo.map.note': 'Sample streets, made up',
  // Over Google's map (the demo's map when it is set up): the streets are
  // real, the people and their house numbers are not.
  'demo.map.noteGoogle': 'Sample people and house numbers, made up',
  'demo.map.googleDown': 'Google’s map isn’t loading — showing the sample’s streets',
};
