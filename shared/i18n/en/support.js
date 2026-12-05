// English words for base.win support's visits (area `support`): the Enter
// page's question (web/src/pages/Enter.jsx), the visits on Settings →
// Members (web/src/pages/Team.jsx) and the line on a manager's Today
// (web/src/pages/Today.jsx). They go through t() (web/src/support-words.js)
// so a later translation needs no rewrite. Not translated yet. The server
// says the first two in its own words too (server/routes/auth.js).
export default {
  // ── The Enter page ──
  'support.ask.why': 'This campaign hasn’t approved a visit from base.win support. Say why you need one, and a manager of the campaign can approve it.',
  'support.ask.label': 'Why you need a visit',
  'support.ask.send': { text: 'Ask for a visit', short: 'Ask' },
  'support.ask.sending': 'Asking…',
  'support.ask.asked': 'Asked. A manager of the campaign has been asked to approve the visit. Once they do, open the desk again from the control centre.',

  // ── Settings → Members ──
  'support.visits.about': 'base.win support can sign in here only on a visit a manager approves. Managers get an email when a visit starts. On a visit, support can’t invite anyone, change roles or permissions, download or export anything, or see or change private fields.',
  'support.visits.lasts': 'A visit lasts',
  'support.visits.hours': { one: '{n} hour', other: '{n} hours' },
  'support.visits.none': 'No visits yet.',
  'support.visits.list': 'base.win support visits',
  'support.visits.asked': 'asked {when}',
  'support.visits.reason': '“{reason}”',
  'support.visits.approvedBy': 'Approved by {name}.',
  'support.visits.approvedFor': 'Approved by {name} for {hours}.',
  'support.visits.declinedBy': 'Declined by {name}.',
  'support.visits.started': 'Started {when}.',
  'support.visits.ended': 'Ended {when}.',
  'support.visits.endedBy': 'Ended {when} by {name}.',
  'support.visits.endsBy': 'Ends by {when}.',
  'support.visits.approve': 'Approve for {hours}',
  'support.visits.approved': 'Approved for {hours}',
  'support.visits.decline': 'Decline',
  'support.visits.declined': 'Declined',
  'support.visits.end': 'End visit',
  'support.visits.endDone': 'Visit ended',
  'support.visits.saved': 'Saved',
  'support.visits.ownOnly': 'Only the campaign’s own managers approve or end visits.',
  'support.visits.invitedStay': 'People base.win invited stay on the team.',
  'support.visits.removeNote': 'Removing doesn’t stop base.win: each visit needs a manager’s approval below.',
  'support.state.asked': 'Asks to visit',
  'support.state.lapsed': 'Not answered in time',
  'support.state.declined': 'Declined',
  'support.state.approved': 'Approved, not started',
  'support.state.on': 'On now',
  'support.state.ended': 'Ended',
  'support.state.over': 'Over',

  // ── Today ──
  'support.today.list': 'base.win support asks to visit',
  'support.today.ask': 'base.win support asks to visit: “{reason}” · Approve or decline',

  // ── Google's cookies, on base.win's own CRM only (web/src/ga.js) ──
  'support.cookies.ask': 'May we use Google’s cookies? They show us how people use base.win and which of our ads bring them here, and let Google personalize the ads you see. Signed in, a yes also tells Google your account’s number, never your name, and lets Google match it by your email, which Google scrambles before it leaves this browser.',
  'support.cookies.region': 'Cookie choice',
  'support.cookies.yes': 'Accept',
  'support.cookies.no': 'No thanks',
  'support.cookies.again': 'Cookie choice',
};
