// The sign-up desk behind base.win/start: someone fills in the form, pays
// the one-time setup fee on the payment page, and watches their own server
// and workspace being set up, then signs in with the first link. It answers
// at /start/api on base.win's own server only (START_DESK=on), and never on
// the demo; on every other server every address there is 404 and its two
// tables stay empty. Even on, it takes no sign-up until base.win's control
// centre says the desk is open (start_state; it says so in a later change),
// and while something a paid sign-up needs is missing, a sign-up goes on a
// waitlist with nothing charged.
//
//   sql.js      start_signups (one per sign-up) and start_state (what the
//               control centre last said)
//   rules.js    the fee, the kinds, the addresses no one may choose, the
//               review words, and the check of what the form sends
//   words.js    every word the desk answers with
//   store.js    on or off, the gate, the tokens, the sealed link, what
//               became of a payment page, the purge
//   stripe.js   the payment page, with base.win's own key (START_STRIPE_KEY)
//   outside.js  DNS (is the address already in use?) and Turnstile
//   routes.js   the routes
//
// Settings, on base.win's own server only: START_DESK, START_STRIPE_KEY,
// START_TURNSTILE_SITE_KEY and START_TURNSTILE_SECRET (both or neither),
// with BASE_FORM_ORIGINS (the pages that may send the form) and
// BASE_TWO_STEP_KEY (seals the link).
import { Hono } from 'hono';
import { desk } from './routes.js';

export { sql } from './sql.js';
// Another route of its own under /start/api goes in ahead of the desk's:
// the desk answers every address there it doesn't have with 404.
export const publicRoutes = new Hono().route('/', desk);
