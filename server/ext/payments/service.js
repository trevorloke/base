// Stripe on Settings → Services (ext/connections lists it): set up, not set
// up, or test mode, and which kind of key is in use; the webhook address to
// paste into Stripe and the events to tick; and Check — one real read from
// Stripe for each thing the server reads there, never a charge, never a
// write. A restricted key may be let read some things and not others: Check
// names each one it may not.
import { keyHeld } from '../../lib/sandbox.js';
import { envName } from '../../lib/envname.js';
import { stripeMode, keyKind, secretKey, webhookSecrets, stripeRequest, StripeError, STRIPE_EVENTS } from './stripe.js';
import { brandHas } from '../../lib/preset.js';

const NEEDS = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'];
const has = (k) => Boolean(String(process.env[k] || '').trim());
export const webhookUrl = (base) => `${String(base || '').replace(/\/+$/, '')}/stripe/webhook`;

// Which kind of key is in use, said as a fact: both kinds are accepted. A
// key of neither kind is not given one (Check says what Stripe makes of it).
const KIND_WORDS = { restricted: 'The key in use is a restricted key.', full: 'The key in use is a full secret key.' };

// On staging and the demo a key that isn't a test key is held: set, and
// not used (lib/sandbox.js). Said here in words, and never the key.
const WHERE = { staging: 'staging', demo: 'the demo' };
export const heldWords = () => `STRIPE_SECRET_KEY is set, but it isn’t a Stripe test key, and this is ${WHERE[envName()] || 'a test server'}: it is not used here. Put a test key (sk_test_…) in its place, or take it out`;

export const stripeService = (base) => {
  const held = keyHeld('STRIPE_SECRET_KEY');
  const missing = NEEDS.filter((k) => !has(k));
  const mode = stripeMode();
  const kind = KIND_WORDS[keyKind()] || '';
  return {
    key: 'stripe',
    name: 'Online payments (Stripe)',
    // Membership dues only where the campaign has a membership.
    for: `Gifts once or monthly${brandHas('membership') ? ' and membership dues' : ''} on the website — card, Apple Pay, Google Pay — with the limit checked and the receipt sent by itself`,
    launch: false,
    missing,
    set: NEEDS.filter(has),
    state: missing.length || held ? 'missing' : mode === 'test' ? 'test' : 'ready',
    detail: held
      ? `${heldWords()}. The website’s donate and join forms say online payments aren’t ready yet`
      : missing.length
      ? 'Not set up: the website’s donate and join forms say online payments aren’t ready yet'
      : mode === 'test'
        ? `Test mode — no real money moves; pay with Stripe’s test cards. Live keys take real gifts. ${kind}`.trim()
        : `Live — gifts are real money. ${kind}`.trim(),
    checkable: true,
    webhook: { url: webhookUrl(base), events: STRIPE_EVENTS, where: 'Stripe: Developers → Webhooks → Add endpoint' },
  };
};

// Each read gives up a little before Services stops waiting (8 s), so a slow
// Stripe is said in Check's own words.
export const CHECK_LIMIT_MS = 7000;

// What the server asks of Stripe, by Stripe's names for them. `write`: the
// server makes these (a checkout, a refund), so the key needs more than read
// there. `all`: the webhook list, which Check alone reads.
const READS = [
  { path: '/checkout/sessions', name: 'checkout sessions', write: true },
  { path: '/payment_intents', name: 'payment intents' },
  { path: '/subscriptions', name: 'subscriptions' },
  { path: '/invoices', name: 'invoices' },
  { path: '/invoice_payments', name: 'invoice payments' },
  { path: '/refunds', name: 'refunds', write: true },
  { path: '/webhook_endpoints', name: 'webhook endpoints', all: true },
];

// What a read cannot show, said apart for a restricted key.
const CANT_TEST = 'Check only reads. It can’t tell whether this restricted key may open a checkout or make a refund without doing one: in Stripe, see that the key has write access to checkout sessions and refunds.';

const list = (names, last) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}` : names[0] || '');
// Never a key in the words, whatever Stripe's own message carries.
const noKeys = (text) => {
  const key = secretKey();
  return (key ? String(text).split(key).join('…') : String(text)).replace(/\b(sk|rk|pk|whsec)_[\w*.…-]+/g, '…');
};

// One list call of one item (the webhooks: all of them, to find ours).
// → { got } (Stripe let the key in) | { refused } (the key may not read
// this) | { badKey } | { silent: why } (no answer, or Stripe's own fault)
const read = async (r, limitMs) => {
  try {
    return { got: await stripeRequest('GET', r.path, { query: { limit: r.all ? 100 : 1 }, timeoutMs: limitMs }) };
  } catch (e) {
    const status = e instanceof StripeError ? e.httpStatus : 0;
    if (status === 401) return { badKey: true };
    if (status === 403) return { refused: true };
    // Any other no from Stripe is about the question, not the key's reach
    // (the webhook list is needed whole, so there it is no answer).
    if (!r.all && status >= 400 && status < 500 && status !== 429) return { got: null };
    return { silent: noKeys(e?.message || e).slice(0, 160) };
  }
};

// The webhook Stripe sends here with, as Stripe lists it. → what is wrong
// with it, or null.
const webhookFault = (endpoints, want, modeWord) => {
  const ep = (endpoints?.data || []).find((e) => String(e?.url || '').replace(/\/+$/, '') === want);
  if (!ep) return `The key works (${modeWord}), but no webhook in Stripe sends to ${want} — add it`;
  if (ep.status && ep.status !== 'enabled') return `The webhook to ${want} is ${ep.status} in Stripe — turn it back on`;
  const events = ep.enabled_events || [];
  const lacking = events.includes('*') ? [] : STRIPE_EVENTS.filter((e) => !events.includes(e));
  if (lacking.length) return `The webhook is there, but it doesn’t send ${lacking.join(', ')}`;
  if (!webhookSecrets().length) return 'The key and the webhook are right; set STRIPE_WEBHOOK_SECRET to the webhook’s signing secret';
  return null;
};

export const checkStripe = async (base, { limitMs = CHECK_LIMIT_MS } = {}) => {
  if (keyHeld('STRIPE_SECRET_KEY')) return { ok: false, said: heldWords() };
  if (!secretKey()) return { ok: false, said: 'STRIPE_SECRET_KEY isn’t set' };
  const modeWord = stripeMode() === 'test' ? 'test mode' : 'live';
  // Side by side: seven reads take as long as the slowest one.
  const answers = await Promise.all(READS.map((r) => read(r, limitMs)));
  if (answers.some((a) => a.badKey)) return { ok: false, said: 'Stripe refused the key' };
  const of = (which) => READS.filter((r, i) => answers[i][which]);
  const refused = of('refused');
  const silent = of('silent');
  if (silent.length === READS.length) {
    const why = answers[0].silent;
    return { ok: false, said: /^Stripe /.test(why) ? why : `Stripe didn’t answer: ${why}` };
  }

  // Stripe took the key: a restricted one is told what Check cannot show.
  const told = (ok, said) => ({ ok, said, ...(keyKind() === 'restricted' ? { todo: CANT_TEST } : {}) });
  const names = (rs) => rs.map((r) => r.name);
  const hooks = READS.findIndex((r) => r.all);
  const again = `Stripe didn’t answer about ${list(names(silent), 'or')} — press Check again`;

  if (refused.some((r) => !r.all)) {
    const give = [
      [refused.filter((r) => r.write), 'write'],
      [refused.filter((r) => !r.write), 'read'],
    ].filter(([rs]) => rs.length).map(([rs, level]) => `${level} access to ${list(names(rs), 'and')}`).join(' and ');
    return told(false, `The key works (${modeWord}), but Stripe won’t let it read ${list(names(refused), 'or')}. In Stripe, give the key ${give}.${silent.length ? ` ${again}.` : ''}`);
  }
  if (silent.length) return told(false, `The key works (${modeWord}), but ${again}`);
  // Payments work without reading the webhook list; only this check is poorer.
  // Not without the webhook's signing secret, though: that fails, as it does
  // for a key that may read the list (webhookFault).
  if (answers[hooks].refused) {
    const cantSee = 'may not read webhook endpoints, so Check can’t see the webhook: look at it in Stripe';
    return webhookSecrets().length
      ? told(true, `The key works (${modeWord}). It ${cantSee}`)
      : told(false, `The key works (${modeWord}), but STRIPE_WEBHOOK_SECRET isn’t set: set it to the webhook’s signing secret. The key ${cantSee}`);
  }
  const fault = webhookFault(answers[hooks].got, webhookUrl(base), modeWord);
  if (fault) return told(false, fault);
  return told(true, `The key works (${modeWord}) and the webhook sends every event base.win needs`);
};
