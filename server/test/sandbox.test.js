// Staging and the demo never use a live payment key (lib/sandbox.js).
//   · On staging and on the demo, a Stripe key is used only when it is a
//     test key by its first letters; a live key, and a key of no known
//     shape, is held: read as not set.
//   · On a client's server and on a developer's machine every key is used
//     as it is set.
//   · The campaign's own key (ext/payments) and base.win's key for the
//     sign-up desk (ext/start) both go through it.
//   · What is held is said by its setting's name, never its value: in
//     /api/health's heldKeys (absent when nothing is held), on Settings →
//     Services, and in Check's words.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { keyHeld, paymentKey, heldKeys, PAYMENT_KEYS } from '../lib/sandbox.js';
import { secretKey, stripeMode, paymentsReady } from '../ext/payments/stripe.js';
import { stripeKey, keyMode } from '../ext/start/stripe.js';
import { stripeService, checkStripe } from '../ext/payments/service.js';

const LIVE = 'sk_live_sentinel0123456789';
const RESTRICTED_LIVE = 'rk_live_sentinel0123456789';
const TEST = 'sk_test_sentinel0123456789';
const RESTRICTED_TEST = 'rk_test_sentinel0123456789';
const ODD = 'whatever-this-is-0123456789';

const KEEP = ['BASE_ENV', 'NODE_ENV', 'RENDER', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'START_STRIPE_KEY'];
const before = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEEP) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; } });
const on = (name, more = {}) => { for (const k of KEEP) delete process.env[k]; Object.assign(process.env, name ? { BASE_ENV: name } : {}, more); };

test('on staging and on the demo only a test key is used; a live key, or one of no known shape, is held', () => {
  for (const name of ['staging', 'demo']) {
    for (const key of [LIVE, RESTRICTED_LIVE, ODD, ` ${LIVE} `]) {
      const env = { BASE_ENV: name, STRIPE_SECRET_KEY: key };
      assert.equal(keyHeld('STRIPE_SECRET_KEY', env), true, `${name}: ${key.trim().slice(0, 8)} is held`);
      assert.equal(paymentKey('STRIPE_SECRET_KEY', env), '');
      assert.deepEqual(heldKeys(env), ['STRIPE_SECRET_KEY']);
    }
    for (const key of [TEST, RESTRICTED_TEST]) {
      const env = { BASE_ENV: name, STRIPE_SECRET_KEY: key };
      assert.equal(keyHeld('STRIPE_SECRET_KEY', env), false);
      assert.equal(paymentKey('STRIPE_SECRET_KEY', env), key);
      assert.deepEqual(heldKeys(env), []);
    }
    assert.deepEqual(heldKeys({ BASE_ENV: name }), [], `${name}: no key set, nothing held`);
  }
});

test('a client’s server and a developer’s machine use every key as it is set', () => {
  for (const env of [{ BASE_ENV: 'production' }, { NODE_ENV: 'production' }, { RENDER: 'true' }, {}, { BASE_ENV: 'Staging' }]) {
    for (const key of [LIVE, RESTRICTED_LIVE, TEST, ODD]) {
      const e = { ...env, STRIPE_SECRET_KEY: key, START_STRIPE_KEY: key };
      assert.equal(paymentKey('STRIPE_SECRET_KEY', e), key);
      assert.equal(paymentKey('START_STRIPE_KEY', e), key);
      assert.deepEqual(heldKeys(e), []);
    }
  }
});

test('both payment keys go through it: the campaign’s own, and base.win’s for the sign-up desk', () => {
  assert.deepEqual([...PAYMENT_KEYS], ['STRIPE_SECRET_KEY', 'START_STRIPE_KEY']);
  on('staging', { STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: 'whsec_x', START_STRIPE_KEY: RESTRICTED_LIVE });
  assert.deepEqual([secretKey(), stripeMode(), paymentsReady()], ['', null, false], 'the campaign’s live key: not set, no mode, payments not ready');
  assert.deepEqual([stripeKey(), keyMode()], ['', null], 'the desk’s live key: no key, so it offers the waiting list');
  assert.deepEqual(heldKeys(), ['STRIPE_SECRET_KEY', 'START_STRIPE_KEY']);
  on('staging', { STRIPE_SECRET_KEY: TEST, STRIPE_WEBHOOK_SECRET: 'whsec_x', START_STRIPE_KEY: RESTRICTED_TEST });
  assert.deepEqual([secretKey(), stripeMode(), paymentsReady()], [TEST, 'test', true]);
  assert.deepEqual([stripeKey(), keyMode()], [RESTRICTED_TEST, 'test']);
  on('production', { STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: 'whsec_x', START_STRIPE_KEY: RESTRICTED_LIVE });
  assert.deepEqual([secretKey(), stripeMode(), paymentsReady()], [LIVE, 'live', true], 'a client’s server takes real gifts as before');
  assert.deepEqual([stripeKey(), keyMode()], [RESTRICTED_LIVE, 'live']);
});

test('Settings → Services says a held key is set and not used, and never shows it; Check asks Stripe nothing', async () => {
  on('staging', { STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: 'whsec_x' });
  const card = stripeService('https://staging.base.win');
  assert.equal(card.state, 'missing');
  assert.match(card.detail, /STRIPE_SECRET_KEY is set, but it isn’t a Stripe test key, and this is staging: it is not used here\./);
  assert.ok(!JSON.stringify(card).includes('sentinel'), 'never the key');
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (...a) => { asked.push(a[0]); throw new Error('no network in this test'); };
  try {
    const said = await checkStripe('https://staging.base.win');
    assert.equal(said.ok, false);
    assert.match(said.said, /it is not used here/);
    assert.ok(!said.said.includes('sentinel'));
  } finally { globalThis.fetch = real; }
  assert.deepEqual(asked, [], 'Stripe is asked nothing with a held key');
  on('demo', { STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: 'whsec_x' });
  assert.match(stripeService('https://demo.base.win').detail, /this is the demo/);
  on('staging', { STRIPE_SECRET_KEY: TEST, STRIPE_WEBHOOK_SECRET: 'whsec_x' });
  assert.equal(stripeService('https://staging.base.win').state, 'test');
  on('production', { STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: 'whsec_x' });
  assert.equal(stripeService('https://a.base.win').state, 'ready');
});
