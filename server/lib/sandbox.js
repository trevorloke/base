// Staging and the demo never use a live payment key (the build plan's rule:
// "Staging and demo never hold live keys"). Both are open to anyone and hold
// only the made-up sample campaign, so real money has no business there.
//
// On those two servers, by name (lib/envname.js SAMPLE_ENVS), a Stripe key
// is used only when it is a test key by its own first letters (sk_test_,
// rk_test_). Any other key is held: read as not set, so nothing is asked of
// Stripe with it, the forms say online payments aren't ready, and the
// sign-up desk offers the waiting list. A key of a shape base.win doesn't
// know is held too: real money is never called a test (ext/payments/stripe.js
// stripeMode has the same rule).
//
// What is held is said by its setting's name, never its value: on Settings →
// Services, and in /api/health (heldKeys), where the staging check reads it
// (scripts/staging-check.mjs) and fails until the key is taken out of Render.
//
// A client's own server, and a developer's machine, use the key they are
// given, as they always did.
//
// Email and texting keys carry no such mark: a test key and a live one look
// alike. So there the rule is about who is reached, not which key: on
// staging and the demo an email, a text or a call goes out only to an
// address or number named in BASE_SANDBOX_TO, and to nobody else, whatever
// key is set. Unset, nothing is sent at all. The people on those servers
// are made up, and a made-up address can be a real person's: with this, a
// visitor to staging can never email or text one.
//
//   BASE_SANDBOX_TO   who staging may reach, separated by commas: an email
//                     address (you@example.org), everyone at a domain
//                     (@example.org), or a phone number (+16045550100).
//                     Read only on staging and the demo.
//
// The three ways out ask reachHeld() before anything is asked of a sender:
// lib/mail/index.js sendEmail, lib/notify.js sendText, and
// ext/texting/twilio.js (texts and calls). The answer each gives is its own
// "not sent", with the words "Staging: not sent" or "Demo: not sent", as a
// ladder's web address has always answered there (ext/ladders/engine.js).
// The staging check still reports any email or texting key that is set.
//
// A leaf file: it reads settings and the environment's name.
import { setting } from '@base-win/shared/old-names';
import { envName, onSampleEnv } from './envname.js';

const TEST_KEY = /^(sk|rk)_test_/;
// The payment keys a server can be given: a campaign's own
// (ext/payments), and base.win's for the sign-up desk (ext/start).
export const PAYMENT_KEYS = Object.freeze(['STRIPE_SECRET_KEY', 'START_STRIPE_KEY']);

const asSet = (name, env) => String(setting(name, env) || '').trim();
// Whether this setting's value is held here: set, on staging or the demo,
// and not a test key.
export const keyHeld = (name, env = process.env) => {
  const value = asSet(name, env);
  return Boolean(value) && onSampleEnv(env) && !TEST_KEY.test(value);
};
// The key to use: as set, or '' when it is held or not set.
export const paymentKey = (name, env = process.env) => (keyHeld(name, env) ? '' : asSet(name, env));
// The names of the settings held here, for /api/health and Settings → Services.
export const heldKeys = (env = process.env) => PAYMENT_KEYS.filter((name) => keyHeld(name, env));

// ── Who staging and the demo may reach ──
const digits = (s) => String(s).replace(/\D/g, '');
// A North American number with or without its 1 is the same number.
const phoneKey = (s) => { const d = digits(s); return d.length === 11 && d.startsWith('1') ? d.slice(1) : d; };
const isPhone = (s) => !String(s).includes('@') && digits(s).length >= 7;
// An address as typed in a To: '"Name" <a@b.c>' or a@b.c.
const emailOf = (s) => (/<([^<>]+)>\s*$/.exec(String(s))?.[1] ?? String(s)).trim().toLowerCase();
export const sandboxList = (env = process.env) => String(setting('BASE_SANDBOX_TO', env) || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const named = (to, list) => {
  if (isPhone(to)) return list.some((x) => isPhone(x) && phoneKey(x) === phoneKey(to));
  const email = emailOf(to);
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return false;
  return list.some((x) => (x.startsWith('@') ? email.endsWith(x) && x.length > 1 : x === email));
};
const WORDS = { staging: 'Staging: not sent', demo: 'Demo: not sent' };
// to: one address or number, or several. → null when it may go out (every
// one of them is named, or this is not staging or the demo), else the
// words for why it was not sent.
export const reachHeld = (to, env = process.env) => {
  if (!onSampleEnv(env)) return null;
  const all = (Array.isArray(to) ? to : [to]).filter((x) => x !== undefined && x !== null && String(x).trim() !== '');
  const list = sandboxList(env);
  return all.length && all.every((x) => named(x, list)) ? null : WORDS[envName(env)];
};
