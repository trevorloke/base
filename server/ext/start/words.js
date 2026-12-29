// Every word the sign-up desk answers with (ext/start). An applicant reads
// them on base.win/start and its progress page, which show them as they
// come: plain words, in the pages' own style, and never the name of the
// payment processor or of any other outside service ("the payment page"),
// as on every page of base.win. The emails the desk sends (mail.js) are
// written at the end, in the same words.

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
  // Two unpaid payment pages are open from this address already (store.js
  // OPEN_PAGES_MAX). A page stays open for about half an hour.
  pagesOpen: 'Two sign-ups from your network are already waiting for payment. Finish one of them, or try again in half an hour.',
  closed: 'Sign-ups open soon.',
  // check-name, when the address can't be looked up just now.
  check: 'Please try the check again.',
  tryAgain: "We couldn't check that address just now. Try again in a minute.",
  payDown: "We couldn't open the payment page. Nothing was charged. Please try again.",
  taken: 'That address is taken. Try another.',
  reserved: 'That address is reserved. Try another.',
  // The list took all it takes in a day (store.js LIST_DAY_MAX).
  listFull: 'The waiting list is full for today. Please try again tomorrow.',
  notFound: "We couldn't find this sign-up.",
  noLink: "Your link isn't ready yet.",
  // The link goes out once. Asked for again, and on the progress page from
  // then on (with and without a server that can send email).
  linkGiven: 'Your link was already handed over on this page. If you still need it, use the link we emailed you, or write to go@base.win for a new one.',
  linkGivenNoEmail: 'Your link was already handed over on this page. If you still need one, write to go@base.win for a new one.',
  // What the progress page says once a paid sign-up has waited a while
  // for its server (with and without a server that can send email).
  paidWaiting: "We have your payment. Your workspace is being made; this can take a while. We'll email you when it's ready.",
  paidWaitingNoEmail: 'We have your payment. Your workspace is being made; this can take a while. Your link will show on this page when it is ready.',
  // What the progress page says in a state that is not one of the steps.
  review: "We're checking your payment. We'll email you within one business day.",
  refused: "We couldn't set this up. We'll refund your payment and email you.",
  problem: "Setting up is taking longer than it should. We've been told. If you haven't heard from us, write to go@base.win.",
  expired: 'This payment page expired. Nothing was charged.',
  cancelled: 'Payment cancelled. Nothing was charged.',
  // No email goes to the list by itself, and no page of the control
  // centre shows who is on it. So the words promise no email: they say so,
  // and what the applicant can do. An applicant reads "the waiting list"
  // everywhere, as the privacy page says it.
  waitlist: "You're on the waiting list. Nothing was charged. We don't email the list automatically: check base.win/start any time, or write to go@base.win to ask when there's room.",
  // The list holds as many as it takes (store.js WAITLIST_MAX): nothing was kept.
  waitlistFull: "The waiting list is full for now, so we didn't keep your details. Write to go@base.win to ask when there's room.",
  // Beside the form's own boxes.
  field: {
    name: 'Enter your name, in at most 120 characters.',
    // A person's or an organization's name: never a web or an email address.
    noAddress: 'Enter a name here, not a web address or an email address.',
    email: 'Enter a valid email address.',
    email2: "The two email addresses don't match.",
    phone: 'Use at most 40 characters for the phone number.',
    org_name: "Enter your organization's name, in at most 120 characters.",
    kind: "Choose what you're running: an election campaign, a nonprofit or advocacy group, or a fundraising campaign.",
    office: 'Use at most 120 characters for the office or race.',
    level: 'Choose the level of the election: municipal, provincial or federal.',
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
    turnstile: "Please confirm you're a person, then try again.",
  },
  // To the control centre's own calls (ops.js). No browser reads these.
  ops: {
    notSigned: 'not signed by base.win',
    tooBig: 'request too large',
    noSuchSignup: 'no such sign-up',
    noSeal: 'nothing to seal the link with: BASE_TWO_STEP_KEY is not set',
    failed: 'something went wrong',
    notNow: (state, said) => `this sign-up is ${state}, so it can't be reported ${said}`,
    notItsAddress: (slug) => `live_origin: not https://${slug}.base.win`,
    linkTooLong: 'link.expires_at: at most 7 days ahead',
  },
};

// The four steps on the progress page, in order.
export const steps = (slug) => ['Payment received', 'Your own server', 'Your workspace is set up', `${slug}.base.win connected`];

// ── The desk's emails (mail.js) ──

// To the applicant, once their workspace is set up: the link to set their
// password (url, the one /link gives), that it works once within 7 days,
// the code their workspace asks for at the first sign-in, and the address
// they sign in at from then on. where says what the link opens:
//   temporary    the server's own temporary address, while <slug>.base.win
//                is being connected
//   connecting   <slug>.base.win, before it is connected
//   live         <slug>.base.win, connected
// It names no outside service and promises no time but the link's 7 days.
// The authenticator line is true because a new organization's server starts
// with two-step sign-in required (lib/setup.js twoStepByDefault).
// again: this link takes the place of an earlier one (the workspace was set
// up again, or a new link was asked for), and the email says so.
// The applicant's own words go in only where a mail program would show them
// as words: a first name or an organization's name written like a web
// address (example.org, example.org/page) is left out, so the one link in
// the email is base.win's. The address they chose is named all the same.
const LIKE_A_LINK = /[\p{L}\p{N}-][.。][\p{L}]{2,}/u;
const likeALink = (s) => LIKE_A_LINK.test(String(s ?? '').normalize('NFKC'));
export const readyEmail = ({ name, orgName, slug, url, where, again = false }) => {
  const address = `${slug}.base.win`;
  const given = String(name || '').trim().split(/\s+/)[0];
  const first = given && !likeALink(given) ? given : 'there';
  const forOrg = orgName && !likeALink(orgName) ? ` for ${orgName}` : '';
  const signIn = `Once your password is set, you sign in at https://${address}.`;
  const after = {
    temporary: `For now, the link opens your workspace at a temporary address while ${address} is being connected. Once ${address} works, sign in at https://${address} with the same password and code.`,
    connecting: `${address} is still being connected. If the link doesn't open yet, try it again a little later. ${signIn}`,
  }[where] || signIn;
  return {
    subject: again ? 'A new link for your base.win workspace' : 'Your base.win workspace is ready',
    text: [
      `Hi ${first},`,
      '',
      ...(again
        ? [`Here is a new link for your base.win workspace${forOrg}. It replaces the earlier link, which no longer works.`]
        : [`Your base.win workspace${forOrg} is ready.`]),
      '',
      'Set your password here. The link works once, within 7 days:',
      url,
      '',
      "The first time you sign in, your workspace asks for a code from an authenticator app on your phone: any app that shows 6-digit codes. If you don't have one yet, install one now.",
      '',
      after,
      '',
      'Questions? Write to go@base.win.',
      '',
      'The base.win team',
    ].join('\n'),
  };
};

// To the owner (START_NOTIFY_TO), as a sign-up moves: its address, its
// organization's name, its kind and its state, and nothing else. Never the
// applicant's name, email or phone: those stay on this server.
const NOTICE = {
  paid: ['paid', 'Paid. It waits for a ready server.'],
  review: ['held for review', 'Paid, and held for you to look at before its server is set up.'],
  problem: ['stopped', 'Setting up stopped. It needs a person.'],
  claimed: ['set up', 'Its server and workspace are set up, and its first sign-in link is ready.'],
};
export const NOTICE_STATES = Object.freeze(Object.keys(NOTICE));
// The kind in the owner's three words; an election campaign also says which
// of the three kinds it is (candidate, slate or nomination).
export const kindSaid = (kind) => {
  const words = KIND_WORDS[kind] || kind;
  return words === KIND_WORDS.candidate ? `${words} (${kind})` : words;
};
// To the owner, about the list as a whole (never anyone on it): it has
// passed `tell` sign-ups (over), or it holds all `max` it takes (full).
// The same words every time, so the sender sends one of a kind in a day.
export const LIST_NOTICES = Object.freeze(['over', 'full']);
export const listEmail = ({ kind, tell, max }) => {
  const full = kind === 'full';
  const many = Number(max).toLocaleString('en-US');
  return {
    subject: full ? 'Waitlist full: base.win/start' : `Waitlist: more than ${tell} sign-ups`,
    text: [
      full
        ? `The waitlist at base.win/start is full: it holds ${many} sign-ups, and takes no more. Someone who tries to join is told so, and asked to write to go@base.win. A place on the list is deleted after 180 days.`
        : `The waitlist at base.win/start now holds more than ${tell} sign-ups.`,
      '',
      'Nothing emails the people on the list by itself, and they were told so: they check base.win/start, or write to go@base.win.',
      '',
      "The Sign-ups page of base.win's control centre shows how many are on it.",
    ].join('\n'),
  };
};
export const noticeEmail = ({ slug, orgName, kind, state }) => {
  const [short, long] = NOTICE[state];
  return {
    subject: `Sign-up ${short}: ${slug}.base.win`,
    text: [
      `${slug}.base.win`,
      `Organization: ${orgName}`,
      `Kind: ${kindSaid(kind)}`,
      `State: ${long}`,
      '',
      "The Sign-ups page of base.win's control centre has the rest.",
    ].join('\n'),
  };
};
