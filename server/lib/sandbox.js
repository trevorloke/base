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
// alike. The staging check still reports any that are set.
//
// A leaf file: it reads settings and the environment's name.
import { setting } from '@base-win/shared/old-names';
import { onSampleEnv } from './envname.js';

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
