// Every word the sign-up desk answers with (ext/start). An applicant reads
// them on base.win/start and its progress page, which show them as they
// come: plain words, in the pages' own style, and never the name of the
// payment processor or of any other outside service ("the payment page"),
// as on every page of base.win.

// The kinds of organization base.win is offered to, in the words and order
// of the demo's chooser (server/demo/kinds/index.js). The form sends one of
// five values; candidate, slate and nomination are the three kinds of
// election campaign. Wherever the desk names a kind, it says it so.
export const KIND_WORDS = Object.freeze({
  candidate: 'Election campaign',
  slate: 'Election campaign',
  nomination: 'Election campaign',
  organization: 'Nonprofit or advocacy group',
  fundraising: 'Fundraising campaign',
});

export const W = {
  // Every address under /start/api where the desk is off, and any it doesn't have.
  notHere: 'not here',
  // A post from any page but base.win's own.
  notFromBaseWin: 'not from base.win',
  json: 'Send the form as JSON.',
  tooBig: 'That is more than the form sends. Please try again.',
  tooMany: 'Too many tries. Please wait a few minutes.',
  closed: 'Sign-ups open soon.',
  // check-name, when the address can't be looked up just now.
  check: 'Please try the check again.',
  tryAgain: "We couldn't check that address just now. Try again in a minute.",
  payDown: "We couldn't open the payment page. Nothing was charged. Please try again.",
  taken: 'That address is taken. Try another.',
  reserved: 'That address is reserved. Try another.',
  notFound: "We couldn't find this sign-up.",
  noLink: "Your link isn't ready yet.",
  // What the progress page says in a state that is not one of the steps.
  review: "We're checking your payment. We'll email you within one business day.",
  refused: "We couldn't set this up. We'll refund your payment and email you.",
  problem: "Setting up is taking longer than it should. We've been told and will email you.",
  expired: 'This payment page expired. Nothing was charged.',
  cancelled: 'Payment cancelled. Nothing was charged.',
  waitlist: "You're on the list. We'll email you when your server is ready. Nothing was charged.",
  // Beside the form's own boxes.
  field: {
    name: 'Enter your name, in at most 120 characters.',
    email: 'Enter a valid email address.',
    phone: 'Use at most 40 characters for the phone number.',
    org_name: "Enter your organization's name, in at most 120 characters.",
    kind: "Choose what you're running: an election campaign, a nonprofit or advocacy group, or a fundraising campaign.",
    office: 'Use at most 120 characters for the office or race.',
    election_date: 'Enter your election day: today or later.',
    country: 'Choose a country.',
    region: 'Use at most 80 characters for the province or state.',
    province: 'Enter a Canadian province or territory, like BC.',
    city: 'Enter your city or town, in at most 80 characters.',
    tz: 'Choose a time zone.',
    slugLength: 'Use 3 to 40 characters.',
    slugShape: 'Use lowercase letters, numbers and hyphens, starting and ending with a letter or number.',
    slugHyphens: "Don't use two hyphens in a row.",
    agree: 'Please accept the User Agreement to continue.',
    terms: 'The User Agreement has changed. Reload the page to read it.',
    plan: 'Choose the Free plan.',
    holds: 'You already have two sign-ups waiting for payment. Finish one of them, or try again later.',
    turnstile: "Please confirm you're a person, then try again.",
  },
};

// The four steps on the progress page, in order.
export const steps = (slug) => ['Payment received', 'Your own server', 'Your workspace is set up', `${slug}.base.win connected`];
