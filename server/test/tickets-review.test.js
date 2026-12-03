// Paid tickets, the review's cases (ext/gatherings money.js, EVENTS spec
// Part C, D), against the stand-in Stripe: a released order of several
// kinds taken again only if the event has room for all of it at once; a
// let-go table is let go, and taken again only if a free one is left; a
// second checkout paid for an order already paid is refunded, never kept
// unrecorded; the money tab and contributions.csv count only contributions
// logged as gifts, and what was collected; refunds of money already taken
// work with the paid switch off; seats let go over the limit reach the
// waiting list; a refund that failed may be asked for again; an offer is
// claimed once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, member, send } from './site-helpers.js';
import { app } from '../index.js';
import { runDueJobs } from '../lib/jobs.js';
import { runAction } from '../lib/events.js';
import { retryCheckout } from '../ext/payments/checkout.js';
import { startFakeStripe } from './fake-stripe.js';
import { confirmDeclarationForTests } from '../ext/gatherings/switch.js';
import { claimCheckout } from '../ext/gatherings/money.js';
import { lockOffer } from '../ext/gatherings/waitlist.js';
import { roomFor as limitRoom } from '../ext/payments/limits.js';
import { campaignDay } from '../lib/gifts.js';
import { TICKET_DECLARATION } from '../../shared/site/wording.js';

const SECRET = 'whsec_tickets_review_test';
const KEY = 'sk_test_tickets_review_0123';
const ENV = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_BASE', 'BASE_PUBLIC_URL'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

let db, mgr, ws, fake, treasurer, gala, general, vip, free;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const today = campaignDay(new Date(), 'America/Vancouver');
const deliver = async (raw, headers) => {
  const r = await app.request('/stripe/webhook', { method: 'POST', headers, body: raw });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const jobs = async () => { for (let i = 0; i < 4; i += 1) await runDueJobs(db, { workspaceId: ws }); };
const orderOf = (id) => one('select * from ticket_orders where id = $1', [id]);
const seatsOf = (id) => rows('select * from tickets where order_id = $1 order by created_at, id', [id]);
const coOf = (orderId) => one('select * from stripe_checkouts where order_id = $1 order by created_at limit 1', [orderId]);
const setCap = (g, n) => db.query('update shifts set capacity = $2 where id = (select shift_id from gatherings where id = $1)', [g.id, n]);
const heldIn = async (g) => Number((await one(
  `select count(*)::int as n from tickets where gathering_id = $1 and (status in ('issued','checked_in') or (status = 'held' and held_until > now()))`, [g.id],
)).n);

const buy = (g, email, qty, extra = {}, ip = undefined) => send('tickets', {
  gathering_id: g.id, first_name: email.split('.')[0], last_name: 'Example', email, declaration: 'on',
  address: '100 Example St', city: 'Exampleton', postal_code: 'V0V 0V0',
  ...Object.fromEntries(Object.entries(qty).map(([k, v]) => [`qty_${k}`, String(v)])), ...extra,
}, { headers: { accept: 'application/json' }, ip });
const order = async (g, email, qty) => {
  const r = await buy(g, email, qty);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const o = await one(`select o.* from ticket_orders o join persons p on p.id = o.person_id where p.email = $1 order by o.created_at desc limit 1`, [email]);
  return { o, co: await coOf(o.id) };
};

before(async () => {
  ({ db, mgr, ws } = await campaign('Events review'));
  ok(await mgr.get('/api/site'));
  for (const k of ENV) delete process.env[k];
  fake = await startFakeStripe({ secret: SECRET, deliver, apiKey: KEY });
  Object.assign(process.env, { STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: fake.url, BASE_PUBLIC_URL: 'http://localhost' });
  treasurer = (await member(mgr, 'treasurer', 'Tia Example')).client;
  ok(await mgr.action('workspace.gatherings', { on: true }));
  confirmDeclarationForTests(true);
  ok(await mgr.action('workspace.ticketsPaid', { on: true }));
  gala = ok(await mgr.action('gathering.create', {
    title: 'Autumn dinner', type: 'gala', slug: 'autumn-dinner', starts_at: soon(24 * 9), ends_at: soon(24 * 9 + 3), capacity: 10, waitlist: true,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: gala.id, on: true }));
  general = ok(await treasurer.action('ticket.type.save', { gathering_id: gala.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  vip = ok(await treasurer.action('ticket.type.save', { gathering_id: gala.id, name: 'Front table', price_cents: 10000, fmv_cents: 4000, fmv_note: 'Caterer' })).type;
  free = await one(`select * from ticket_types where gathering_id = $1 and price_cents = 0 and not walk_in`, [gala.id]);
});
after(async () => {
  confirmDeclarationForTests(false);
  await fake?.close();
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('a released order of two kinds is taken again only with room for all of it at once', async () => {
  const { o, co } = await order(gala, 'two.kinds@example.org', { [general.id]: 2, [vip.id]: 2 });
  await fake.expire(co.session_id);
  assert.equal((await orderOf(o.id)).status, 'released');
  // Others take the room meanwhile: 8 of 10.
  ok(await mgr.action('ticket.order.free', { gathering_id: gala.id, type_id: free.id, units: 8 - (await heldIn(gala)), name: 'Walk Example' }));
  assert.equal(await heldIn(gala), 8);
  // A retry: 4 seats don't fit in 2, though each kind's 2 would.
  await db.query(`update stripe_checkouts set status = 'failed', session_id = null where id = $1`, [co.id]);
  await assert.rejects(
    runAction(db, { workspaceId: ws, actorId: null, action: 'site.form.tickets' }, (tx, emit) => retryCheckout(tx, { workspaceId: ws }, co.id, emit)),
    /sold out/,
  );
  assert.equal(await heldIn(gala), 8);
  // Paid late (the old session): refunded, never 12 seats in a room of 10.
  const late = await order(gala, 'late.two@example.org', { [general.id]: 1, [vip.id]: 1 });
  await fake.expire(late.co.session_id);
  const [r] = await fake.pay(late.co.session_id);
  assert.match(r.body.result, /tickets issued/, 'one of each fits in 2');
  assert.equal(await heldIn(gala), 10);
  // The first order, paid now: no room for its 4.
  const [r2] = await fake.pay(co.session_id);
  assert.match(r2.body.result, /refunding/);
  assert.equal(await heldIn(gala), 10);
});

test('a let-go table goes back; paid late with no free table, the order is refunded', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Table night', type: 'gala', slug: 'table-night', starts_at: soon(24 * 8), ends_at: soon(24 * 8 + 3), capacity: 40, seating: true,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const tbl = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Table of 4', seats_per: 4, price_cents: 4000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  ok(await mgr.action('gathering.tables.add', { gathering_id: g.id, count: 1, seats: 4 }));
  const a = await order(g, 'first.table@example.org', { [tbl.id]: 1 });
  const table = (await seatsOf(a.o.id))[0].table_id;
  assert.ok(table, 'seated at the one table');
  await fake.expire(a.co.session_id);
  assert.ok((await seatsOf(a.o.id)).every((t) => t.status === 'released' && t.table_id === null), 'let go with its table');
  const b = await order(g, 'second.table@example.org', { [tbl.id]: 1 });
  assert.equal((await seatsOf(b.o.id))[0].table_id, table, 'the table went to the next order');
  const [r] = await fake.pay(a.co.session_id);
  assert.match(r.body.result, /refunding/, 'no free table: sold out');
  const seats = await seatsOf(a.o.id);
  assert.ok(seats.every((t) => t.status === 'released' && t.table_id === null));
  const at = await rows(`select order_id from tickets where table_id = $1 and status in ('issued', 'held')`, [table]);
  assert.ok(at.every((t) => t.order_id === b.o.id), 'one party at the table');
  const p = await one('select * from stripe_payments where checkout_id = $1', [a.co.id]);
  assert.equal(p.refund_reason, 'sold_out');
  // A second table: a late payment takes it.
  ok(await mgr.action('gathering.tables.add', { gathering_id: g.id, count: 1, seats: 4, start: 2 }));
  const c = await order(g, 'third.table@example.org', { [tbl.id]: 1 });
  await fake.expire(c.co.session_id);
  const [r2] = await fake.pay(c.co.session_id);
  assert.match(r2.body.result, /tickets issued/);
  const cs = await seatsOf(c.o.id);
  assert.ok(cs.every((t) => t.status === 'issued' && t.table_id && t.table_id !== table));
});

test('a second checkout paid for an order already paid: that payment recorded and refunded, the order as it was', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Twice night', type: 'gala', slug: 'twice-night', starts_at: soon(24 * 7), ends_at: soon(24 * 7 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 3000, fmv_cents: 1000, fmv_note: 'Caterer' })).type;
  const first = await order(g, 'twice.payer@example.org', { [kind.id]: 1 });
  // A second checkout for the same held order (two claims at once).
  const { result: second } = await runAction(db, { workspaceId: ws, actorId: null, action: 'gathering.waitlist.claim' }, (tx, emit) => claimCheckout(tx, { workspaceId: ws }, emit, {
    order: first.o, g: { ...g, slate: null }, personId: first.o.person_id, email: 'twice.payer@example.org', base: 'http://localhost/site',
    declaration: TICKET_DECLARATION, successUrl: 'http://localhost/site/events/twice-night/thanks', cancelUrl: 'http://localhost/site/events/twice-night',
  }));
  const co2 = await one('select * from stripe_checkouts where id = $1', [second.checkoutId]);
  const { openCheckout } = await import('../ext/payments/checkout.js');
  await openCheckout(db, { workspaceId: ws }, co2.id, { action: 'test' });
  const opened = await one('select * from stripe_checkouts where id = $1', [co2.id]);
  await fake.pay(first.co.session_id);
  assert.equal((await orderOf(first.o.id)).status, 'paid');
  const [r] = await fake.pay(opened.session_id);
  assert.notEqual(r.body.result, 'already recorded');
  const p2 = await one('select * from stripe_payments where checkout_id = $1', [co2.id]);
  assert.ok(p2, 'the second payment is recorded');
  assert.equal(p2.refund_reason, 'duplicate');
  await jobs();
  const pi = fake.sessions.get(opened.session_id).payment_intent;
  assert.ok(fake.refunds.find((x) => x.payment_intent === pi), 'refunded through Stripe');
  assert.equal((await one('select status from stripe_payments where id = $1', [p2.id])).status, 'refunded');
  const after = await orderOf(first.o.id);
  assert.equal(after.status, 'paid', 'the order stands on its first payment');
  assert.ok((await seatsOf(first.o.id)).every((t) => t.status === 'issued'));
  assert.ok((await one('select deleted_at from gifts where id = $1', [after.gift_id])).deleted_at === null, 'its gift stands');
});

test('the money tab and contributions.csv count only contributions logged as gifts, and what was collected', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Count night', type: 'gala', slug: 'count-night', starts_at: soon(24 * 6), ends_at: soon(24 * 6 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const good = await order(g, 'good.payer@example.org', { [kind.id]: 1 });
  await fake.pay(good.co.session_id);
  const odd = await order(g, 'odd.payer@example.org', { [kind.id]: 1 });
  await fake.send('checkout.session.completed', { ...fake.complete(odd.co.session_id), amount_total: 4000 });
  assert.equal((await orderOf(odd.o.id)).flag, 'amount_differs');
  const m = ok(await treasurer.get(`/api/gatherings/${g.id}/money`));
  assert.equal(m.totals.contribution_cents, 3000, 'only the logged gift');
  assert.equal(m.totals.gross_cents, 5000 + 4000, 'what was collected');
  const row = m.orders.find((x) => x.id === odd.o.id);
  assert.equal(row.gift_cents, 0);
  assert.equal(row.collected_cents, 4000);
  const csv = await (await app.request(`/api/gatherings/${g.id}/contributions.csv`, { headers: { cookie: treasurer.cookie } })).text();
  assert.match(csv, /,Collected,Needs you/);
  const line = csv.split('\n').find((l) => l.includes('odd.payer@example.org'));
  assert.match(line, /50\.00,20\.00,0\.00,/, 'no contribution logged');
  assert.match(line, /40\.00,Amount differs/);
});

test('the dashboard’s money counts as the money tab does: gifts logged, money collected — not a no-donor payment or a gift voided since', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Tally night', type: 'gala', slug: 'tally-night', starts_at: soon(24 * 6), ends_at: soon(24 * 6 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const good = await order(g, 'tally.good@example.org', { [kind.id]: 1 });
  await fake.pay(good.co.session_id);
  // The buyer gone before the payment landed: no donor, no gift.
  const lost = await order(g, 'tally.lost@example.org', { [kind.id]: 1 });
  await db.query('update persons set deleted_at = now() where id = $1', [lost.o.person_id]);
  assert.equal((await fake.pay(lost.co.session_id))[0].body.result, 'no_donor');
  // Its gift voided after the order.
  const voided = await order(g, 'tally.void@example.org', { [kind.id]: 1 });
  await fake.pay(voided.co.session_id);
  const vo = await orderOf(voided.o.id);
  assert.ok(vo.gift_id);
  await db.query('update gifts set deleted_at = now() where id = $1', [vo.gift_id]);
  // Less collected than the order said.
  const odd = await order(g, 'tally.odd@example.org', { [kind.id]: 1 });
  await fake.send('checkout.session.completed', { ...fake.complete(odd.co.session_id), amount_total: 4000 });

  const m = ok(await treasurer.get(`/api/gatherings/${g.id}/money`)).totals;
  const d = ok(await treasurer.get(`/api/gatherings/${g.id}/dashboard`)).money;
  assert.equal(m.contribution_cents, 3000, 'the money tab: only the one gift still logged');
  assert.equal(d.contribution_cents, m.contribution_cents, 'the dashboard: the same');
  assert.equal(d.taken_cents, m.gross_cents, 'taken is what was collected');
  assert.equal(d.taken_cents, 5000 * 3 + 4000);
  assert.equal(d.fmv_cents, m.fmv_cents);
  assert.equal(d.refunded_cents, m.refunded_cents);
});

test('refunds of money already taken work with the paid switch off', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Off night', type: 'gala', slug: 'off-night', starts_at: soon(24 * 5), ends_at: soon(24 * 5 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const a = await order(g, 'off.one@example.org', { [kind.id]: 1 });
  await fake.pay(a.co.session_id);
  const b = await order(g, 'off.two@example.org', { [kind.id]: 1 });
  await fake.pay(b.co.session_id);
  ok(await mgr.action('workspace.ticketsPaid', { on: false }));
  ok(await treasurer.action('ticket.order.refund', { order_id: a.o.id }));
  const r = ok(await mgr.action('gathering.cancel', { id: g.id, refund: 'all' }));
  assert.equal(r.refunding, 1, 'the other order refunded too');
  await jobs();
  for (const x of [a, b]) {
    const p = await one('select status from stripe_payments where checkout_id = $1', [x.co.id]);
    assert.equal(p.status, 'refunded');
  }
  ok(await mgr.action('workspace.ticketsPaid', { on: true }));
});

test('seats let go over the limit reach the waiting list', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Limit night', type: 'gala', slug: 'limit-night', starts_at: soon(24 * 4), ends_at: soon(24 * 4 + 3), capacity: 1, waitlist: true,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const { o, co } = await order(g, 'near.edge@example.org', { [kind.id]: 1 });
  const wait = await send('tickets', { gathering_id: g.id, [`qty_${kind.id}`]: '1', first_name: 'Wes', email: 'wes.wait@example.org', waitlist: '1' }, { headers: { accept: 'application/json' } });
  assert.equal(wait.status, 200, JSON.stringify(wait.json));
  const w = await one('select * from workspaces where id = $1', [ws]);
  ok(await mgr.action('gift.log', { person_id: o.person_id, amount_cents: (await limitRoom(db, w, o.person_id)).roomCents - 1000, date: today }));
  const [r] = await fake.pay(co.session_id);
  assert.match(r.body.result, /over_limit/);
  const ev = await rows(`select payload from events where workspace_id = $1 and entity_type = 'ticket_order' and entity_id = $2`, [ws, o.id]);
  assert.ok(ev.some((e) => (typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload).released === 1), 'released, for the waiting list');
  const queued = await rows(`select * from jobs where workspace_id = $1 and kind = 'gathering.waitlistOffer'`, [ws]);
  assert.ok(queued.length >= 1, 'an offer queued');
  await db.query(`update jobs set run_at = now() - interval '1 minute' where workspace_id = $1 and kind = 'gathering.waitlistOffer' and status = 'pending'`, [ws]);
  await jobs();
  const offered = await one(`select * from ticket_waitlist where gathering_id = $1`, [g.id]);
  assert.equal(offered.status, 'offered');
  // An offer is claimed once: the claim's write locks it, and a second
  // claim (a double tap) finds it gone.
  const claim = () => runAction(db, { workspaceId: ws, actorId: null, action: 'gathering.waitlist.claim' }, async (tx) => {
    await lockOffer(tx, ws, offered.id);
    await tx.query(`update ticket_waitlist set status = 'claimed' where id = $1`, [offered.id]);
  });
  await claim();
  await assert.rejects(claim(), (e) => e.gone === true);
});

test('a refund that failed for good may be asked for again', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Retry night', type: 'gala', slug: 'retry-night', starts_at: soon(24 * 3), ends_at: soon(24 * 3 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const a = await order(g, 'retry.one@example.org', { [kind.id]: 1 });
  await fake.pay(a.co.session_id);
  const p = await one('select * from stripe_payments where checkout_id = $1', [a.co.id]);
  // Stripe said no for good.
  await db.query(`update stripe_payments set status = 'refund_failed', refund_reason = 'desk', refund_error = 'card closed' where id = $1`, [p.id]);
  const m = ok(await treasurer.get(`/api/gatherings/${g.id}/money`));
  const row = m.orders.find((x) => x.id === a.o.id);
  assert.equal(row.can_refund, true);
  assert.equal(row.flag, 'refund_failed');
  ok(await treasurer.action('ticket.order.refund', { order_id: a.o.id }));
  await jobs();
  assert.equal((await one('select status from stripe_payments where id = $1', [p.id])).status, 'refunded');
  assert.equal((await orderOf(a.o.id)).status, 'refunded');
});

test('asked again after Stripe said no for good: a new idempotency key, so not Stripe’s cached refusal; a retry of one attempt keeps its key', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Second ask', type: 'gala', slug: 'second-ask', starts_at: soon(24 * 3), ends_at: soon(24 * 3 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const a = await order(g, 'second.ask@example.org', { [kind.id]: 1 });
  await fake.pay(a.co.session_id);
  const p = await one('select * from stripe_payments where checkout_id = $1', [a.co.id]);
  const asks = () => fake.calls.filter((c) => c.method === 'POST' && c.path === '/v1/refunds' && c.params?.metadata?.base_payment === p.id).map((c) => c.idem);
  // An outage first (tried again under the same key), then a refusal for good.
  fake.failRefunds(true);
  try {
    ok(await treasurer.action('ticket.order.refund', { order_id: a.o.id }));
    await runDueJobs(db, { workspaceId: ws });
    await db.query(`update jobs set run_at = now() where workspace_id = $1 and status = 'pending'`, [ws]);
    fake.failRefunds('card_closed');
    await jobs();
  } finally {
    fake.failRefunds(false);
  }
  let pay = await one('select * from stripe_payments where id = $1', [p.id]);
  assert.equal(pay.status, 'refund_failed');
  const first = asks();
  assert.ok(first.length >= 2, `tried more than once (${first.length})`);
  assert.equal(new Set(first).size, 1, 'every try of one attempt has the same key');
  ok(await treasurer.action('ticket.order.refund', { order_id: a.o.id }));
  await jobs();
  pay = await one('select * from stripe_payments where id = $1', [p.id]);
  assert.equal(pay.status, 'refunded', pay.refund_error || '');
  assert.notEqual(asks().at(-1), first[0], 'the second ask has its own key');
  assert.equal(fake.refunds.filter((r) => r.metadata?.base_payment === p.id).reduce((n, r) => n + r.amount, 0), 5000, 'refunded once');
  assert.equal((await orderOf(a.o.id)).status, 'refunded');
});

test('who paid stays with money: History says booked, the list says cancelled for a refund', async () => {
  const staff = await member(mgr, 'staff', 'Sal Example');
  ok(await mgr.action('permission.member.set', { user_id: staff.id, grant: [], deny: ['money'] }));
  const g = ok(await mgr.action('gathering.create', {
    title: 'Quiet night', type: 'gala', slug: 'quiet-night', starts_at: soon(24 * 2), ends_at: soon(24 * 2 + 3), capacity: 20,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const a = await order(g, 'quiet.buyer@example.org', { [kind.id]: 1 });
  await fake.pay(a.co.session_id);
  const tl = ok(await staff.client.get(`/api/persons/${a.o.person_id}/timeline`)).entries.filter((e) => e.kind.startsWith('event_'));
  assert.ok(tl.length && tl.every((e) => e.kind !== 'event_bought' && !/Bought/.test(e.title)), 'no “Bought tickets” without money');
  const mine = ok(await mgr.get(`/api/persons/${a.o.person_id}/timeline`)).entries.filter((e) => e.kind === 'event_bought');
  assert.equal(mine.length, 1, 'a money role sees it');
  ok(await treasurer.action('ticket.order.refund', { order_id: a.o.id }));
  await jobs();
  const list = ok(await staff.client.get(`/api/gatherings/${g.id}/attendees`)).attendees;
  assert.ok(list.length && list.every((x) => x.status !== 'refunded'));
  assert.equal(ok(await mgr.get(`/api/gatherings/${g.id}/attendees`)).attendees[0].status, 'refunded');
});

test('held places are capped: per buyer, and per address, for an event', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Hold night', type: 'gala', slug: 'hold-night', starts_at: soon(24 * 2), ends_at: soon(24 * 2 + 3), capacity: 200,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer', max_per_order: 50 })).type;
  for (let i = 0; i < 2; i += 1) assert.equal((await buy(g, 'hog.holder@example.org', { [kind.id]: 1 })).status, 200);
  const third = await buy(g, 'hog.holder@example.org', { [kind.id]: 1 });
  assert.equal(third.status, 409);
  assert.equal(third.json.field, 'email');
  const ip = '203.0.113.77';
  for (let i = 0; i < 4; i += 1) assert.equal((await buy(g, `from.here${i}@example.org`, { [kind.id]: 1 }, {}, ip)).status, 200);
  const fifth = await buy(g, 'from.here9@example.org', { [kind.id]: 1 }, {}, ip);
  assert.equal(fifth.status, 429);
  assert.equal((await buy(g, 'from.elsewhere@example.org', { [kind.id]: 1 }, {}, '203.0.113.78')).status, 200, 'another address is fine');
});

test('held seats are capped too: 20 at once per buyer, and per address, however they are split into orders', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Seat cap night', type: 'gala', slug: 'seat-cap-night', starts_at: soon(24 * 2), ends_at: soon(24 * 2 + 3), capacity: 500,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Dinner', price_cents: 5000, fmv_cents: 4900, fmv_note: 'Caterer', max_per_order: 50 })).type;
  const table = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Table', price_cents: 40000, fmv_cents: 39500, fmv_note: 'Caterer', seats_per: 8, max_per_order: 5 })).type;
  // One order over the cap.
  const big = await buy(g, 'big.holder@example.org', { [kind.id]: 21 }, {}, '198.51.100.1');
  assert.equal(big.status, 409, JSON.stringify(big.json));
  assert.equal(big.json.field, 'email');
  assert.match(big.json.error, /places/);
  assert.doesNotMatch(big.json.error, /ticket/i);
  // Two orders that together go over it: a table counts its seats.
  const t2 = await buy(g, 'two.orders@example.org', { [table.id]: 2 }, {}, '198.51.100.2');
  assert.equal(t2.status, 200, JSON.stringify(t2.json));
  const more = await buy(g, 'two.orders@example.org', { [kind.id]: 5 }, {}, '198.51.100.3');
  assert.equal(more.status, 409, 'two tables (16 seats) and 5 more is 21');
  assert.equal((await buy(g, 'two.orders@example.org', { [kind.id]: 4 }, {}, '198.51.100.4')).status, 200, '20 is fine');
  // One address, several buyers.
  const ip = '198.51.100.9';
  assert.equal((await buy(g, 'here.one@example.org', { [kind.id]: 15 }, {}, ip)).status, 200);
  assert.equal((await buy(g, 'here.two@example.org', { [kind.id]: 6 }, {}, ip)).status, 429);
  assert.equal((await buy(g, 'here.three@example.org', { [kind.id]: 5 }, {}, ip)).status, 200, 'up to 20 from one address');
});

test('a payment recorded by the desk can email the buyer their places', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Cheque night', type: 'gala', slug: 'cheque-night', starts_at: soon(24 * 2), ends_at: soon(24 * 2 + 3), capacity: 40,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Table of 8', seats_per: 8, price_cents: 5000, fmv_cents: 2000, fmv_note: 'Caterer' })).type;
  const p = await mgr.createPerson('Spo Sponsor', { email: 'spo.sponsor@example.org' });
  const r = ok(await treasurer.action('ticket.order.record', {
    gathering_id: g.id, person_id: p.id, lines: [{ type_id: kind.id, units: 1 }], method: 'cheque', paid_on: today, send_places: true,
  }));
  assert.equal(r.emailed, true);
  const job = await one(`select * from jobs where workspace_id = $1 and kind = 'gathering.ticketEmail' and payload->>'order_id' = $2`, [ws, r.order_id]);
  assert.ok(job, 'the ticket email is queued in the same write');
  const m = ok(await treasurer.get(`/api/gatherings/${g.id}/money`));
  assert.equal(m.orders.find((o) => o.id === r.order_id).has_email, true);
});

test('the cancel step knows how many paid orders hold money: only someone who sees money is told', async () => {
  const g = ok(await mgr.action('gathering.create', {
    title: 'Paid supper', type: 'gala', slug: 'paid-supper', starts_at: soon(24 * 3), ends_at: soon(24 * 3 + 3), capacity: 40,
  })).gathering;
  const kind = ok(await treasurer.action('ticket.type.save', { gathering_id: g.id, name: 'Supper', price_cents: 4000, fmv_cents: 1500, fmv_note: 'Caterer' })).type;
  assert.equal(ok(await mgr.get(`/api/gatherings/${g.id}`)).gathering.paid_orders, 0);
  const p = await mgr.createPerson('Pat Payer', { email: 'pat.payer@example.org' });
  ok(await treasurer.action('ticket.order.record', { gathering_id: g.id, person_id: p.id, lines: [{ type_id: kind.id, units: 2 }], method: 'cheque', paid_on: today }));
  assert.equal(ok(await mgr.get(`/api/gatherings/${g.id}`)).gathering.paid_orders, 1);
  assert.equal(ok(await treasurer.get(`/api/gatherings/${g.id}`)).gathering.paid_orders, 1);
  const sol = await member(mgr, 'staff', 'Sol Example');
  ok(await mgr.action('permission.member.set', { user_id: sol.id, grant: [], deny: ['money'] }));
  const staff = sol.client;
  assert.ok(!('paid_orders' in ok(await staff.get(`/api/gatherings/${g.id}`)).gathering), 'no money count without money');
});
