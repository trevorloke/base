// Promo codes, member prices and extras (ext/gatherings/promos.js, sums.js,
// EVENTS spec 4.19), against the stand-in Stripe. The maths (percent off
// rounded down per ticket, an amount off per ticket, never below 0, the
// member price only with the member code); codes and priced extras wait for
// paid tickets; a code's uses are counted from live orders; the member code
// works only for a current member (ext/membership) and says the same words
// to anyone else; a priced extra's fair value is part of the order's fair
// value; a free extra works with paid tickets off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, hit, send } from './site-helpers.js';
import { app } from '../index.js';
import { startFakeStripe } from './fake-stripe.js';
import { confirmDeclarationForTests } from '../ext/gatherings/switch.js';
import { ticketMoney, unitPrice } from '../ext/gatherings/sums.js';
import { newId } from '../lib/events.js';

const SECRET = 'whsec_gala_promos_test';
const KEY = 'sk_test_gala_promos_0123';
const ENV = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_BASE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

let db, mgr, ws, fake, gala, dinner, parking, coat;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const deliver = async (raw, headers) => {
  const r = await app.request('/stripe/webhook', { method: 'POST', headers, body: raw });
  return { status: r.status, body: await r.json().catch(() => null) };
};

before(async () => {
  ({ db, mgr, ws } = await campaign('Gala promos'));
  ok(await mgr.get('/api/site'));
  for (const k of ENV) delete process.env[k];
  fake = await startFakeStripe({ secret: SECRET, deliver, apiKey: KEY });
  Object.assign(process.env, { STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: fake.url });
  ok(await mgr.action('workspace.gatherings', { on: true }));
  gala = ok(await mgr.action('gathering.create', {
    title: 'Harvest dinner', type: 'gala', slug: 'harvest-dinner', starts_at: soon(24 * 10), ends_at: soon(24 * 10 + 3), capacity: 40,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: gala.id, on: true }));
});
after(async () => {
  confirmDeclarationForTests(false);
  await fake?.close();
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('the maths: member price, percent off per ticket rounded down, amount off, never below 0', () => {
  const t = { id: 't', price_cents: 9999, fmv_cents: 4000, member_price_cents: 8000, seats_per: 1 };
  assert.equal(unitPrice(t), 9999);
  assert.equal(unitPrice(t, { members: true }), 8000);
  assert.equal(unitPrice(t, { promo: { percent_off: 10 } }), 9999 - 999);
  assert.equal(unitPrice(t, { promo: { amount_off_cents: 20000 } }), 0);
  assert.equal(unitPrice(t, { promo: { percent_off: 10, type_id: 'other' } }), 9999, 'a code for another kind');
  const m = ticketMoney([{ type: t, units: 2 }], { promo: { percent_off: 50 }, addons: [{ addon: { id: 'a', name: 'Parking', price_cents: 2000, fmv_cents: 2000 }, qty: 1 }] });
  // 9999 → 5000 each (4999 off); fair value 4000 each; parking all fair value.
  assert.deepEqual([m.total, m.fmv, m.contribution], [5000 * 2 + 2000, 4000 * 2 + 2000, 2000]);
});

test('free extras work with paid tickets off; codes and priced extras wait for paid tickets', async () => {
  coat = ok(await mgr.action('ticket.addon.save', { gathering_id: gala.id, name: 'Coat check', max_per_order: 2 })).addon;
  assert.equal((await mgr.action('ticket.addon.save', { gathering_id: gala.id, name: 'Parking', price_cents: 2000, fmv_cents: 2000, fmv_note: 'Lot fee' })).status, 409);
  assert.equal((await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'EARLY', percent_off: 10 })).status, 404);
  const free = ok(await mgr.get(`/api/gatherings/${gala.id}`)).types.find((y) => !y.walk_in);
  const r = await send('tickets', { gathering_id: gala.id, [`qty_${free.id}`]: 1, [`addon_${coat.id}`]: 2, first_name: 'Ivy', email: 'ivy.coat@example.org' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const took = await one('select qty, price_cents from ticket_order_addons where addon_id = $1', [coat.id]);
  assert.deepEqual([took.qty, took.price_cents], [2, 0]);
  const tooMany = await send('tickets', { gathering_id: gala.id, [`qty_${free.id}`]: 1, [`addon_${coat.id}`]: 3, first_name: 'Ivy', email: 'ivy.coat@example.org' });
  assert.equal(tooMany.status, 400);
  // A code typed while paid tickets are off: refused, generic.
  const code = await send('tickets', { gathering_id: gala.id, [`qty_${free.id}`]: 1, promo: 'EARLY', first_name: 'Ivy', email: 'ivy.coat@example.org' });
  assert.equal(code.json.field, 'promo');
  const page = await hit('/site/events/harvest-dinner');
  assert.match(page.text, /Coat check/);
  assert.ok(!page.text.includes('name="promo"'), 'no code box while paid tickets are off');
});

const buy = (email, extra = {}, n = 2) => send('tickets', {
  gathering_id: gala.id, [`qty_${dinner.id}`]: String(n), first_name: 'Pat', email, declaration: 'on',
  address: '100 Example St', city: 'Exampleton', postal_code: 'V0V 0V0', ...extra,
}, { headers: { accept: 'application/json' } });
const lastCheckout = () => one(`select * from stripe_checkouts where workspace_id = $1 order by created_at desc limit 1`, [ws]);

test('a code takes money off each ticket; its uses are counted; one per spelling', async () => {
  confirmDeclarationForTests(true);
  ok(await mgr.action('workspace.ticketsPaid', { on: true }));
  dinner = ok(await mgr.action('ticket.type.save', { gathering_id: gala.id, name: 'Dinner', price_cents: 10000, fmv_cents: 4000, fmv_note: 'Caterer: $40 a plate', member_price_cents: 8000 })).type;
  parking = ok(await mgr.action('ticket.addon.save', { gathering_id: gala.id, name: 'Parking', price_cents: 2000, fmv_cents: 2000, fmv_note: 'Lot fee' })).addon;
  assert.equal((await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'x!', percent_off: 10 })).status, 400);
  assert.equal((await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'BOTH', percent_off: 10, amount_off_cents: 100 })).status, 400);
  const early = ok(await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'EARLY', percent_off: 10, max_uses: 1 })).promo;
  assert.equal((await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'early', amount_off_cents: 500 })).status, 409);
  const page = await hit('/site/events/harvest-dinner');
  assert.match(page.text, /name="promo"/);
  assert.match(page.text, /Members: \$80/);
  const r = await buy('pat.early@example.org', { promo: 'early', [`addon_${parking.id}`]: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const co = await lastCheckout();
  assert.equal(co.amount_cents, 9000 * 2 + 2000);
  assert.equal(co.fmv_cents, 4000 * 2 + 2000);
  assert.equal(co.contribution_cents, 5000 * 2);
  const o = await one('select promo_id, total_cents from ticket_orders where id = $1', [co.order_id]);
  assert.equal(o.promo_id, early.id);
  // Used up while that order holds its places.
  const again = await buy('sam.early@example.org', { promo: 'EARLY' });
  assert.equal(again.status, 400);
  assert.equal(again.json.field, 'promo');
  const list = ok(await mgr.get(`/api/gatherings/${gala.id}`)).promos;
  assert.equal(list.find((x) => x.id === early.id).uses, 1);
  // Stopped: it no longer works, and the spelling is free again.
  ok(await mgr.action('ticket.promo.stop', { id: early.id }));
  ok(await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'Early', amount_off_cents: 500 }));
});

test('the member code: a current member’s price; anyone else is told the same as a wrong code', async () => {
  ok(await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'MEMBER', members: true }));
  const stranger = await buy('not.member@example.org', { promo: 'MEMBER' });
  assert.equal(stranger.status, 400);
  const wrong = await buy('not.member@example.org', { promo: 'NOPE' });
  assert.equal(stranger.json.error, wrong.json.error);
  // A member: a term to next year.
  const m = await mgr.createPerson('Mo Member', { email: 'mo.member@example.org' });
  await db.query(
    `insert into member_terms (id, workspace_id, person_id, term_years, starts_on, ends_on, source) values ($1, $2, $3, 1, current_date, current_date + 300, 'paper')`,
    [newId(), ws, m.id],
  );
  const r = await buy('mo.member@example.org', { promo: 'MEMBER' }, 1);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const co = await lastCheckout();
  assert.equal(co.amount_cents, 8000);
  assert.equal(co.contribution_cents, 4000);
  // A lapsed term: no longer.
  await db.query(`update member_terms set ends_on = current_date - 1 where person_id = $1`, [m.id]);
  assert.equal((await buy('mo.member@example.org', { promo: 'MEMBER' }, 1)).status, 400);
});

test('a code that takes the whole price off: the free path, places issued, no checkout (spec D.3)', async () => {
  ok(await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'GUEST100', percent_off: 100 }));
  const before = (await rows('select id from stripe_checkouts where workspace_id = $1', [ws])).length;
  const r = await buy('gus.guest@example.org', { promo: 'GUEST100' }, 2);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!r.json.checkout_url, 'no Stripe page for a total of 0');
  assert.equal((await rows('select id from stripe_checkouts where workspace_id = $1', [ws])).length, before);
  const o = await one(`select o.id, o.total_cents, (select count(*)::int from tickets t where t.order_id = o.id and t.status = 'issued') as n
    from ticket_orders o join persons p on p.id = o.person_id where o.workspace_id = $1 and lower(p.email) = 'gus.guest@example.org'`, [ws]);
  assert.equal(o.total_cents, 0);
  assert.equal(o.n, 2);
});

test('a member price of 0: the free path for a current member', async () => {
  const comp = ok(await mgr.action('ticket.type.save', { gathering_id: gala.id, name: 'Board dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer', member_price_cents: 0 })).type;
  const m = await mgr.createPerson('Bo Board', { email: 'bo.board@example.org' });
  await db.query(
    `insert into member_terms (id, workspace_id, person_id, term_years, starts_on, ends_on, source) values ($1, $2, $3, 1, current_date, current_date + 300, 'paper')`,
    [newId(), ws, m.id],
  );
  const r = await send('tickets', {
    gathering_id: gala.id, [`qty_${comp.id}`]: '1', first_name: 'Bo', email: 'bo.board@example.org', promo: 'MEMBER',
  }, { headers: { accept: 'application/json' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!r.json.checkout_url);
  const t = await one(`select t.status from tickets t join ticket_orders o on o.id = t.order_id where o.person_id = $1`, [m.id]);
  assert.equal(t.status, 'issued');
});

test('off: codes and extras answer not found', async () => {
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.action('ticket.promo.save', { gathering_id: gala.id, code: 'LATE', percent_off: 5 })).status, 404);
  assert.equal((await mgr.action('ticket.addon.save', { gathering_id: gala.id, name: 'Wine' })).status, 404);
  ok(await mgr.action('workspace.gatherings', { on: true }));
});
