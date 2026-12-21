// Stripe for the sign-up desk (ext/start), over plain fetch: open a payment
// page (a Checkout Session) for the setup fee, read one back, close one.
//
//   START_STRIPE_KEY   base.win's own key, restricted to Checkout Sessions
//                      (write), PaymentIntents (read) and Charges (read) —
//                      the host's environment only, never the repo. Never
//                      a campaign's STRIPE_SECRET_KEY (ext/payments).
//
// The address and the form encoding are ext/payments' own (apiBase,
// formEncode: STRIPE_API_BASE stands in for Stripe in tests). What Stripe
// says when it refuses stays here: the applicant only ever hears
// words.payDown, and no error carries the key.
import { paymentKey } from '../../lib/sandbox.js';
import { apiBase, formEncode } from '../payments/stripe.js';
import { FEE } from './rules.js';

// On staging only a test key is used; any other is held, and read as not
// set (lib/sandbox.js).
export const stripeKey = () => paymentKey('START_STRIPE_KEY');
// 'live' | 'test' | null. A key of any other shape is no key at all.
export const keyMode = () => {
  const k = stripeKey();
  if (/^(rk|sk)_live_/.test(k)) return 'live';
  if (/^(rk|sk)_test_/.test(k)) return 'test';
  return null;
};

// How long a payment page stays open: 31 minutes. Stripe takes 30 at the
// least, counted from when it makes the page, so a minute more keeps a slow
// network or a clock a little ahead from turning the page down.
export const PAGE_OPEN_S = 31 * 60;
// Where Stripe sends the browser back: the progress page, or the form.
export const statusPage = (id, t) => `https://base.win/start/status/?id=${encodeURIComponent(id)}&t=${encodeURIComponent(t)}`;
export const formPage = (id) => `https://base.win/start/?cancelled=${encodeURIComponent(id)}`;

export class DeskStripeError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'DeskStripeError';
    this.status = status;
  }
}

const call = async (method, path, { params, idempotencyKey, timeoutMs = 10_000 } = {}) => {
  let res;
  try {
    res = await fetch(`${apiBase()}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${stripeKey()}`,
        ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: params ? formEncode(params).toString() : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new DeskStripeError(e?.name === 'TimeoutError' ? `no answer in ${Math.round(timeoutMs / 1000)} s` : 'not reached');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || typeof body !== 'object') throw new DeskStripeError(`answered ${res.status}`, res.status);
  return body;
};

// What the payment page asks for: the setup fee of <slug>.base.win, by card,
// once. The same sign-up never opens two (the idempotency key is its id).
export const checkoutParams = ({ id, t, slug, email, at }) => ({
  mode: 'payment',
  payment_method_types: ['card'],
  line_items: [{
    price_data: {
      currency: FEE.currency,
      unit_amount: FEE.cents,
      product_data: { name: 'base.win setup', description: `One-time setup of ${slug}.base.win` },
    },
    quantity: 1,
  }],
  customer_email: email,
  client_reference_id: id,
  metadata: { signup_id: id, slug },
  payment_intent_data: { metadata: { signup_id: id } },
  success_url: statusPage(id, t),
  cancel_url: formPage(id),
  expires_at: Math.floor(at / 1000) + PAGE_OPEN_S,
});

// → { id, url } of the new payment page.
export const openCheckout = async (fields) => {
  const s = await call('POST', '/checkout/sessions', { params: checkoutParams(fields), idempotencyKey: `signup-${fields.id}` });
  if (typeof s.id !== 'string' || !s.id || typeof s.url !== 'string' || !/^https:\/\//.test(s.url)) throw new DeskStripeError('no payment page in the answer');
  return { id: s.id, url: s.url };
};

// The page as Stripe has it now, with its payment and that payment's charge
// (whose outcome says how risky Stripe found the card).
export const readCheckout = (session) => call('GET', `/checkout/sessions/${encodeURIComponent(session)}?${new URLSearchParams({ 'expand[]': 'payment_intent.latest_charge' })}`);

// Closes an open page → the page as Stripe has it after. Stripe refuses a
// page already paid (or already closed): that is an error here.
export const expireCheckout = (session) => call('POST', `/checkout/sessions/${encodeURIComponent(session)}/expire`);
