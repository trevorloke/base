// Online payments, the parts that need no database: Stripe's signature (and
// what is refused), its form encoding, the two API-version shapes of an
// invoice, the limit rule a checkout is asked against, and Settings →
// Services' Check against a stand-in Stripe: which kind of key is in use,
// and each thing a restricted key may not read, by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  verifySignature, signPayload, formEncode, invoiceSubscription, invoicePaymentIntent, chargeRefs, stripeMode, paymentsReady, eventTime, keyKind, STRIPE_EVENTS,
} from '../ext/payments/stripe.js';
import { stripeService, checkStripe, CHECK_LIMIT_MS } from '../ext/payments/service.js';
import { startFakeStripe } from './fake-stripe.js';
import { fits, monthlyMax } from '../ext/payments/limits.js';
import { overLimitEmail } from '../ext/payments/refunds.js';

const SECRET = 'whsec_unit_secret';
const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });

test('a signature Stripe would send is accepted; a wrong secret, a changed body, an old or future timestamp, or none is refused', () => {
  // t is a whole second and the check reads the clock again, so a case one
  // second from the five-minute line can flip when a second ticks over between
  // the two: the cases near the line keep ten seconds' room.
  const t = Math.floor(Date.now() / 1000);
  assert.equal(verifySignature(body, signPayload(body, SECRET, t), [SECRET]).ok, true);
  assert.equal(verifySignature(Buffer.from(body), signPayload(body, SECRET, t), [SECRET]).ok, true, 'the raw bytes');
  assert.equal(verifySignature(body, signPayload(body, 'whsec_other', t), [SECRET]).why, 'signature doesn’t match');
  assert.equal(verifySignature(`${body} `, signPayload(body, SECRET, t), [SECRET]).ok, false, 'one byte more');
  assert.equal(verifySignature(body, signPayload(body, SECRET, t - 301), [SECRET]).why, 'too old (or the server clock is wrong)');
  assert.equal(verifySignature(body, signPayload(body, SECRET, t + 310), [SECRET]).ok, false, 'from the future');
  assert.equal(verifySignature(body, signPayload(body, SECRET, t - 290), [SECRET]).ok, true, 'inside five minutes');
  assert.equal(verifySignature(body, '', [SECRET]).why, 'no signature');
  assert.equal(verifySignature(body, `t=${t}`, [SECRET]).why, 'no v1 signature');
  assert.equal(verifySignature(body, `v1=${'a'.repeat(64)}`, [SECRET]).why, 'no timestamp');
  assert.equal(verifySignature(body, `t=${t},v1=zz`, [SECRET]).ok, false, 'not hex');
  assert.equal(verifySignature(body, signPayload(body, SECRET, t), []).why, 'no webhook secret is set');
  // Stripe sends one v1 per secret while a secret is being rolled; either matches.
  const two = `${signPayload(body, 'whsec_old', t)},v1=${signPayload(body, SECRET, t).split('v1=')[1]}`;
  assert.equal(verifySignature(body, two, [SECRET]).ok, true);
  assert.equal(verifySignature(body, signPayload(body, 'whsec_old', t), ['whsec_new', 'whsec_old']).ok, true, 'a comma list of secrets');
});

test('Stripe’s form encoding: nested objects and lists', () => {
  const f = formEncode({ mode: 'payment', line_items: [{ quantity: 1, price_data: { currency: 'cad', unit_amount: 5000 } }], metadata: { a: 'b' }, skip: null });
  assert.equal(decodeURIComponent(f.toString()),
    'mode=payment&line_items[0][quantity]=1&line_items[0][price_data][currency]=cad&line_items[0][price_data][unit_amount]=5000&metadata[a]=b');
});

test('an invoice, in either API version’s shape: its subscription, our metadata, its payment intent', () => {
  const modern = { id: 'in_1', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1', metadata: { base_checkout: 'c1' } } } };
  assert.deepEqual(invoiceSubscription(modern), { subscriptionId: 'sub_1', metadata: { base_checkout: 'c1' }, known: true });
  const legacy = { id: 'in_2', subscription: { id: 'sub_2' }, subscription_details: { metadata: { base_checkout: 'c2' } }, payment_intent: 'pi_2' };
  assert.deepEqual(invoiceSubscription(legacy), { subscriptionId: 'sub_2', metadata: { base_checkout: 'c2' }, known: true });
  assert.equal(invoiceSubscription({ id: 'in_3', object: 'invoice' }).known, false, 'neither: read it again from Stripe');
  assert.equal(invoiceSubscription({ id: 'in_4', parent: null }).subscriptionId, null, 'a one-off invoice');
  assert.equal(invoicePaymentIntent(legacy), 'pi_2');
  assert.equal(invoicePaymentIntent({ payments: { data: [{ status: 'open', payment: { payment_intent: 'pi_open' } }, { status: 'paid', payment: { payment_intent: { id: 'pi_paid' } } }] } }), 'pi_paid');
  assert.equal(invoicePaymentIntent(modern), null, 'not on the object: listed from Stripe');
  assert.deepEqual(chargeRefs({ object: 'charge', id: 'ch_1', payment_intent: 'pi_1' }), { paymentIntent: 'pi_1', charge: 'ch_1' });
  assert.deepEqual(chargeRefs({ object: 'dispute', id: 'dp_1', charge: 'ch_2', payment_intent: { id: 'pi_2' } }), { paymentIntent: 'pi_2', charge: 'ch_2' });
  assert.equal(eventTime({ created: 1_700_000_000 }).toISOString(), '2023-11-14T22:13:20.000Z');
});

test('the mode follows the key; ready needs both keys', () => {
  const saved = { k: process.env.STRIPE_SECRET_KEY, w: process.env.STRIPE_WEBHOOK_SECRET };
  try {
    delete process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_WEBHOOK_SECRET;
    assert.deepEqual([stripeMode(), paymentsReady()], [null, false]);
    process.env.STRIPE_SECRET_KEY = 'sk_test_abc';
    assert.deepEqual([stripeMode(), paymentsReady()], ['test', false], 'no webhook secret: nothing would ever come back');
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    assert.deepEqual([stripeMode(), paymentsReady()], ['test', true]);
    process.env.STRIPE_SECRET_KEY = 'rk_live_abc';
    assert.equal(stripeMode(), 'live');
    // The kind of key, from its first letters: both kinds are accepted.
    assert.equal(keyKind(), 'restricted');
    process.env.STRIPE_SECRET_KEY = 'rk_test_abc';
    assert.deepEqual([stripeMode(), keyKind()], ['test', 'restricted']);
    process.env.STRIPE_SECRET_KEY = 'sk_test_abc';
    assert.equal(keyKind(), 'full');
    process.env.STRIPE_SECRET_KEY = 'sk_live_abc';
    assert.equal(keyKind(), 'full');
    // A publishable key pasted in the secret key's place (or anything else)
    // is neither kind: no secret key at all.
    for (const k of ['pk_live_abc', 'pk_test_abc', 'not-a-key']) {
      process.env.STRIPE_SECRET_KEY = k;
      assert.equal(keyKind(), null, k);
    }
    delete process.env.STRIPE_SECRET_KEY;
    assert.equal(keyKind(), null, 'no key: no kind');
  } finally {
    if (saved.k === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = saved.k;
    if (saved.w === undefined) delete process.env.STRIPE_WEBHOOK_SECRET; else process.env.STRIPE_WEBHOOK_SECRET = saved.w;
  }
});

test('the limit a checkout is asked against: once, monthly for the rest of the year, and a whole year beside the monthly gifts running', () => {
  const room = { capCents: 142970, monthIndex: 10, slate: 'council', givenCents: 0, committedCents: 0, monthlyActiveCents: 0, roomCents: 142970 };
  assert.equal(monthlyMax(142970), 11900, '$1,429.70 a year → $119 a month');
  assert.equal(fits(room, { cadence: 'once', amountCents: 142970 }).ok, true);
  assert.equal(fits(room, { cadence: 'once', amountCents: 142971 }).ok, false);
  assert.equal(fits(room, { cadence: 'monthly', amountCents: 11900 }).ok, true);
  const used = { ...room, givenCents: 130000, roomCents: 12970 };
  assert.equal(fits(used, { cadence: 'monthly', amountCents: 6500 }).ok, false, 'November and December: $130 is over the $129.70 left');
  assert.equal(fits(used, { cadence: 'monthly', amountCents: 6400 }).ok, true);
  const running = { ...room, monthlyActiveCents: 6000 };
  assert.equal(fits(running, { cadence: 'monthly', amountCents: 6000 }).ok, false, 'beside $60 a month already, $60 more is $1,440 a year');
  assert.equal(fits(running, { cadence: 'monthly', amountCents: 5900 }).ok, true);
  const said = fits(used, { cadence: 'once', amountCents: 20000 });
  assert.match(said.message, /over this year’s \$1,429\.70 limit for contributions to the city council slate/);
  assert.ok(!/1,300|130/.test(said.message), 'never what they have given');
  assert.equal(fits({ ...room, capCents: null }, { cadence: 'once', amountCents: 99999999 }).ok, true, 'no rule known: nothing to check against');
});

test('the refund email says it plainly, without the donor’s own giving', () => {
  const once = overLimitEmail({ campaign: 'North Shore 2026', firstName: 'Mina', amountCents: 50000, paidOn: '2026-11-09', kind: 'donation', cadence: 'once' });
  assert.equal(once.subject, 'Your gift to North Shore 2026 was refunded');
  assert.match(once.text, /^Hi Mina,/);
  assert.match(once.text, /Your gift of \$500\.00 on November 9, 2026 would have taken you over this year’s limit/);
  assert.match(once.text, /refunded the full \$500\.00 to your card/);
  const dues = overLimitEmail({ campaign: 'North Shore 2026', firstName: '', amountCents: 2500, paidOn: '2026-11-09', kind: 'membership', cadence: 'once' });
  assert.equal(dues.subject, 'About your North Shore 2026 membership');
  assert.match(dues.text, /^Hello,/);
  assert.match(dues.text, /your membership hasn’t started/);
});

// ── Settings → Services: the Stripe row and its Check, against the stand-in ──
const BASE = 'https://base.example.org/northshore';
const HOOK = `${BASE}/stripe/webhook`;
const FULL = 'sk_test_check_full_0123456789abcd';
const NARROW = 'rk_test_check_narrow_0123456789wxyz';
const NARROW_LIVE = 'rk_live_check_narrow_0123456789wxyz';
// What the server reads from Stripe: the stand-in's name for each, and the
// words Check uses for it.
const READS = {
  'checkout/sessions': 'checkout sessions',
  payment_intents: 'payment intents',
  subscriptions: 'subscriptions',
  invoices: 'invoices',
  invoice_payments: 'invoice payments',
  refunds: 'refunds',
  webhook_endpoints: 'webhook endpoints',
};
const PASS = 'The key works (test mode) and the webhook sends every event base.win needs';
const CANT_TEST = /can’t tell whether this restricted key may open a checkout or make a refund without doing one/;

const withStripe = async (fn) => {
  const names = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_BASE'];
  const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  const fake = await startFakeStripe({ secret: SECRET });
  fake.endpoints([{ id: 'we_1', url: HOOK, status: 'enabled', enabled_events: STRIPE_EVENTS }]);
  process.env.STRIPE_API_BASE = fake.url;
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  try {
    await fn(fake);
  } finally {
    for (const k of names) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    await fake.close();
  }
};
// Never a key, nor the end of one, in anything Services is told.
const noKey = (answer, key) => {
  const all = JSON.stringify(answer);
  assert.ok(!all.includes(key) && !all.includes(key.slice(-8)) && !all.includes(SECRET), `no key text in: ${all}`);
  assert.ok(!/\b(sk|rk|whsec)_/.test(all), `nothing shaped like a key in: ${all}`);
};

test('the Services row says which kind of key is in use, as a fact: no warning, nothing refused', async () => {
  await withStripe(async () => {
    process.env.STRIPE_SECRET_KEY = NARROW;
    let s = stripeService(BASE);
    assert.equal(s.state, 'test');
    assert.match(s.detail, /^Test mode — no real money moves/);
    assert.match(s.detail, /The key in use is a restricted key\.$/);
    noKey(s, NARROW);
    process.env.STRIPE_SECRET_KEY = FULL;
    s = stripeService(BASE);
    assert.equal(s.state, 'test');
    assert.match(s.detail, /^Test mode — .*The key in use is a full secret key\.$/);
    process.env.STRIPE_SECRET_KEY = 'sk_live_not_real';
    s = stripeService(BASE);
    assert.deepEqual([s.state, s.detail], ['ready', 'Live — gifts are real money. The key in use is a full secret key.']);
    process.env.STRIPE_SECRET_KEY = NARROW_LIVE;
    s = stripeService(BASE);
    assert.deepEqual([s.state, s.detail], ['ready', 'Live — gifts are real money. The key in use is a restricted key.']);
    // A fact on the row, and no more: neither kind is flagged or given something to do.
    assert.deepEqual([s.flagged, s.flagWord, s.todo, s.missing], [undefined, undefined, undefined, []]);
    noKey(s, NARROW_LIVE);
    // A publishable key in the secret key's place is no secret key: the row
    // never calls it one (Check says Stripe refused it).
    for (const k of ['pk_live_not_a_secret_key', 'pk_test_not_a_secret_key']) {
      process.env.STRIPE_SECRET_KEY = k;
      s = stripeService(BASE);
      assert.ok(!/key in use|secret key|restricted/.test(s.detail), `${k}: “${s.detail}”`);
      assert.match(s.detail, /\.$/, 'a whole sentence, with nothing hanging after it');
    }
    delete process.env.STRIPE_SECRET_KEY;
    s = stripeService(BASE);
    assert.equal(s.state, 'missing');
    assert.ok(!/key in use/.test(s.detail), 'no key: no kind to state');
  });
});

test('Check asks Stripe once for each thing the server reads, and only reads', async () => {
  await withStripe(async (fake) => {
    process.env.STRIPE_SECRET_KEY = FULL;
    const c = await checkStripe(BASE);
    assert.deepEqual(c, { ok: true, said: PASS }, 'a full key passes all, in the words it always had');
    const asked = fake.calls.filter((x) => x.path.startsWith('/v1/'));
    assert.deepEqual(asked.map((x) => x.path).sort(), Object.keys(READS).map((r) => `/v1/${r}`).sort(), 'one call each');
    assert.ok(asked.every((x) => x.method === 'GET' && x.idem === null), 'never a write');
    for (const x of asked) assert.equal(x.query.limit, x.path === '/v1/webhook_endpoints' ? '100' : '1', `${x.path}: one item is enough`);
    assert.equal(fake.sessions.size + fake.refunds.length, 0, 'nothing was made');
    noKey(c, FULL);
  });
});

test('Check names each thing a restricted key may not read, and exactly those', async () => {
  await withStripe(async (fake) => {
    process.env.STRIPE_SECRET_KEY = NARROW;
    // A restricted key that may read everything: the same pass, and what a read cannot show.
    let c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [true, PASS]);
    assert.match(c.todo, CANT_TEST);
    noKey(c, NARROW);
    // One at a time.
    for (const [resource, words] of Object.entries(READS)) {
      fake.refuse([resource]);
      c = await checkStripe(BASE);
      assert.ok(c.said.includes(words), `${resource}: named in “${c.said}”`);
      for (const w of Object.values(READS).filter((x) => x !== words)) {
        assert.ok(!new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(c.said), `${resource}: “${w}” is not named in “${c.said}”`);
      }
      assert.match(c.said, /^The key works \(test mode\)/, 'Stripe took the key: it is its reach that is short');
      // The webhook list is read by Check alone: without it payments still work.
      assert.equal(c.ok, resource === 'webhook_endpoints', resource);
      assert.match(c.todo, CANT_TEST);
      noKey(c, NARROW);
    }
    // Several at once: each is named, with what to give the key.
    fake.refuse(['refunds', 'invoice_payments', 'subscriptions']);
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key works (test mode), but Stripe won’t let it read subscriptions, invoice payments or refunds. In Stripe, give the key write access to refunds and read access to subscriptions and invoice payments.']);
    fake.refuse(['checkout/sessions', 'webhook_endpoints']);
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key works (test mode), but Stripe won’t let it read checkout sessions or webhook endpoints. In Stripe, give the key write access to checkout sessions and read access to webhook endpoints.']);
    noKey(c, NARROW);
    // A live restricted key says live.
    process.env.STRIPE_SECRET_KEY = NARROW_LIVE;
    fake.refuse(['invoices']);
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key works (live), but Stripe won’t let it read invoices. In Stripe, give the key read access to invoices.']);
    noKey(c, NARROW_LIVE);
    // Nothing refused any more: the webhook is looked at as before.
    fake.refuse([]);
    fake.endpoints([]);
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, `The key works (live), but no webhook in Stripe sends to ${HOOK} — add it`]);
    assert.match(c.todo, CANT_TEST);
    assert.ok(fake.calls.filter((x) => x.path.startsWith('/v1/')).every((x) => x.method === 'GET'), 'reads only, all the way through');
  });
});

test('Check: a key that may not read the webhook list passes only once the webhook’s signing secret is set, as a full key does', async () => {
  await withStripe(async (fake) => {
    process.env.STRIPE_SECRET_KEY = NARROW;
    fake.refuse(['webhook_endpoints']);
    let c = await checkStripe(BASE);
    assert.equal(c.ok, true, 'the secret is set: payments work without that read');
    // No signing secret: nothing Stripe sends is taken, so the website's forms
    // stay closed. Check says so, whichever kind of key it is.
    delete process.env.STRIPE_WEBHOOK_SECRET;
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key works (test mode), but STRIPE_WEBHOOK_SECRET isn’t set: set it to the webhook’s signing secret. The key may not read webhook endpoints, so Check can’t see the webhook: look at it in Stripe']);
    assert.match(c.todo, CANT_TEST);
    noKey(c, NARROW);
    fake.refuse([]);
    process.env.STRIPE_SECRET_KEY = FULL;
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key and the webhook are right; set STRIPE_WEBHOOK_SECRET to the webhook’s signing secret'], 'a full key: as it always was');
  });
});

test('Check: a key Stripe refuses, a Stripe that fails, and never a key in the words', async () => {
  await withStripe(async (fake) => {
    // A stand-in that was given another key: every read is refused outright.
    const other = await startFakeStripe({ secret: SECRET, apiKey: 'sk_test_some_other_key' });
    try {
      process.env.STRIPE_API_BASE = other.url;
      process.env.STRIPE_SECRET_KEY = NARROW;
      assert.deepEqual(await checkStripe(BASE), { ok: false, said: 'Stripe refused the key' });
    } finally {
      await other.close();
      process.env.STRIPE_API_BASE = fake.url;
    }
    // Stripe failing on some reads (the stand-in's words carry the key, the
    // worst a service could do): which reads, and no key.
    fake.refuse({ refunds: 500, invoices: 500 });
    let c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key works (test mode), but Stripe didn’t answer about invoices or refunds — press Check again']);
    noKey(c, NARROW);
    // Failing on every read: nothing was learned about the key.
    fake.refuse(Object.fromEntries(Object.keys(READS).map((r) => [r, 500])));
    c = await checkStripe(BASE);
    assert.equal(c.ok, false);
    assert.match(c.said, /^Stripe didn’t answer: /);
    assert.equal(c.todo, undefined);
    noKey(c, NARROW);
    // Refused on one and failing on another: both said.
    fake.refuse({ refunds: 403, invoices: 503 });
    c = await checkStripe(BASE);
    assert.deepEqual([c.ok, c.said], [false, 'The key works (test mode), but Stripe won’t let it read refunds. In Stripe, give the key write access to refunds. Stripe didn’t answer about invoices — press Check again.']);
    noKey(c, NARROW);
    // No key at all: nothing is asked.
    fake.refuse([]);
    fake.reset();
    delete process.env.STRIPE_SECRET_KEY;
    assert.deepEqual(await checkStripe(BASE), { ok: false, said: 'STRIPE_SECRET_KEY isn’t set' });
    assert.equal(fake.calls.length, 0);
  });
});

test('Check answers inside the 8 seconds Services gives it, however slow Stripe is', async () => {
  await withStripe(async (fake) => {
    process.env.STRIPE_SECRET_KEY = NARROW;
    assert.ok(CHECK_LIMIT_MS < 8000, 'each read gives up before Services does');
    // Every read slow: one after another this would take seven times as long.
    fake.slow(1200);
    let t = Date.now();
    let c = await checkStripe(BASE);
    let took = Date.now() - t;
    assert.deepEqual([c.ok, c.said], [true, PASS]);
    assert.ok(took < 4000, `side by side: ${took} ms for seven reads of 1.2 s each`);
    // Slower than the limit (a short one here, to keep the test quick): it gives up and says so.
    t = Date.now();
    c = await checkStripe(BASE, { limitMs: 300 });
    took = Date.now() - t;
    assert.equal(c.ok, false);
    assert.match(c.said, /^Stripe didn’t answer/);
    assert.ok(took < 1100, `gave up at the limit: ${took} ms`);
    noKey(c, NARROW);
    fake.slow(0);
  });
});
