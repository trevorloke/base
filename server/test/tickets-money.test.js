// Paid tickets (ext/gatherings money.js, ext/payments, EVENTS spec Part C),
// against a stand-in Stripe (fake-stripe.js). The declaration's confirmation
// is stood in for here only (switch.js confirmDeclarationForTests): as
// shipped, paid tickets cannot be turned on. The maths; the second switch
// (manager only, Events on, payments set up, the declaration confirmed);
// a priced kind needs its fair value first, typed by someone who sees money;
// the website's paid order is a card-only checkout with its seats held past
// Stripe's expiry, the buyer matched by email only, no tag; the declaration
// and the visitor's limit are about the contribution part only; the payment
// lands once as tickets and a gift for the contribution part on the event's
// slate (none at 0), never against a different amount; an expired page or
// the hold's end lets the seats go, a retry holds them again or says they're
// sold out, a late payment is issued if there's room and refunded if not;
// over the limit, the whole order is refunded (D2); each refund has its own
// key, metadata and words, the over-limit one as it always was; partial
// refunds and disputes flag the order; the desk records a cheque on a date
// and a slate, never cash with a contribution; money is only for those who
// see it; contributions.csv lists each paid order.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { campaign, member, hit, send } from './site-helpers.js';
import { app } from '../index.js';
import { runDueJobs } from '../lib/jobs.js';
import { runAction } from '../lib/events.js';
import { retryCheckout } from '../ext/payments/checkout.js';
import { startFakeStripe } from './fake-stripe.js';
import { confirmDeclarationForTests } from '../ext/gatherings/switch.js';
import { ticketMoney, contributionPer } from '../ext/gatherings/sums.js';
import { TICKET_DECLARATION, TICKET_DECLARATION_CONFIRMED } from '../../shared/site/wording.js';
import { campaignDay } from '../lib/gifts.js';
import { roomFor } from '../ext/payments/limits.js';
import { liveStrings } from '../ext/site/translate.js';
import { DEFAULT_SLATE } from '@base-win/shared/canvass';

const SECRET = 'whsec_tickets_money_test';
const KEY = 'sk_test_tickets_money_0123';
const ENV = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_BASE', 'RESEND_API_KEY'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;
const emails = [];

let db, mgr, ws, fake, treasurer, staff, gala, general, table, free;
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
// What's left this year for someone on the default slate, less a little.
const almostAll = async (personId, less) => {
  const w = await one('select * from workspaces where id = $1', [ws]);
  return (await roomFor(db, w, personId)).roomCents - less;
};
const seatsOf = (id) => rows('select * from tickets where order_id = $1 order by created_at, id', [id]);

before(async () => {
  ({ db, mgr, ws } = await campaign('Events money'));
  ok(await mgr.get('/api/site'));
  for (const k of ENV) delete process.env[k];
  fake = await startFakeStripe({ secret: SECRET, deliver, apiKey: KEY });
  Object.assign(process.env, { STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: fake.url, RESEND_API_KEY: 'test-key' });
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      emails.push(JSON.parse(init.body));
      return new Response('{"id":"x"}', { status: 200 });
    }
    return realFetch(url, init);
  };
  treasurer = (await member(mgr, 'treasurer', 'Tess Example')).client;
  staff = await member(mgr, 'staff', 'Stu Example');
  ok(await mgr.action('workspace.gatherings', { on: true }));
});
after(async () => {
  confirmDeclarationForTests(false);
  globalThis.fetch = realFetch;
  await fake?.close();
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('the maths: only the part above fair value is a contribution, per ticket', () => {
  const vip = { id: 'a', name: 'VIP', price_cents: 25000, fmv_cents: 9000, seats_per: 1 };
  const tbl = { id: 'b', name: 'Table of 8', price_cents: 15000, fmv_cents: 9000, seats_per: 8 };
  const rsvp = { id: 'c', name: 'Free', price_cents: 0, fmv_cents: null, seats_per: 1 };
  const m = ticketMoney([{ type: vip, units: 2 }, { type: tbl, units: 1 }, { type: rsvp, units: 1 }]);
  assert.deepEqual([m.total, m.fmv, m.contribution, m.seats], [50000 + 120000, 18000 + 72000, 32000 + 48000, 11]);
  assert.deepEqual(m.items.map((i) => [i.unit_cents, i.quantity]), [[25000, 2], [15000, 8]], 'a free kind is no line item');
  assert.equal(contributionPer({ price_cents: 5000, fmv_cents: 9000 }), 0, 'fair value above the price: no contribution');
  assert.equal(ticketMoney([{ type: { price_cents: 5000, fmv_cents: 9000 }, units: 1 }]).fmv, 5000);
});

test('the paid switch: shipped unconfirmed; a manager only; Events, payments and the declaration first', async () => {
  assert.equal(TICKET_DECLARATION_CONFIRMED, false, 'as shipped, paid tickets cannot be turned on');
  assert.match(TICKET_DECLARATION, /above the tickets’ fair market value is a contribution/);
  const r = await mgr.action('workspace.ticketsPaid', { on: true });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'Paid tickets wait for your financial agent to confirm the declaration.');
  assert.equal(ok(await mgr.get('/api/gatherings/switch')).paidBlockedBy, 'declaration');
  const before = (await liveStrings(db, { id: ws })).map((x) => x.place);
  assert.ok(before.includes('ui:event.book') && !before.some((x) => x.startsWith('ui:event.paid.')), 'paid words wait for paid tickets');
  confirmDeclarationForTests(true);
  for (const c of [treasurer, staff.client]) assert.equal((await c.action('workspace.ticketsPaid', { on: true })).status, 403);
  const key = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal((await mgr.action('workspace.ticketsPaid', { on: true })).json.error, 'Online payments aren’t set up yet.');
  process.env.STRIPE_SECRET_KEY = key;
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.action('workspace.ticketsPaid', { on: true })).json.error, 'Turn Events on first');
  ok(await mgr.action('workspace.gatherings', { on: true }));
  ok(await mgr.action('workspace.ticketsPaid', { on: true }));
  const sw = ok(await mgr.get('/api/gatherings/switch'));
  assert.equal(sw.paid, true);
  assert.ok((await liveStrings(db, { id: ws })).some((x) => x.place === 'ui:event.paid.pay'), 'listed for translation once on');
  assert.equal(sw.paidBlockedBy, null);
  // Events off: paid is off with it.
  ok(await mgr.action('workspace.gatherings', { on: false }));
  ok(await mgr.action('workspace.gatherings', { on: true }));
  assert.equal(ok(await mgr.get('/api/gatherings/switch')).paid, true, 'the paid key is kept, read only while Events are on');
});

test('a priced kind: its own switch, at least $1, its fair value first, typed by money', async () => {
  gala = ok(await mgr.action('gathering.create', {
    title: 'Spring gala dinner', type: 'gala', slug: 'spring-gala-dinner', starts_at: soon(24 * 12), ends_at: soon(24 * 12 + 4), capacity: 30,
    location: '100 Example Hall Rd',
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: gala.id, on: true }));
  const base = { gathering_id: gala.id, name: 'Dinner' };
  assert.equal((await mgr.action('ticket.type.save', { ...base, price_cents: 50 })).json.error, 'The smallest amount we can take online is $1.00.');
  const noFmv = await mgr.action('ticket.type.save', { ...base, price_cents: 25000 });
  assert.equal(noFmv.status, 409);
  assert.equal(noFmv.json.error, 'Enter the fair market value first');
  assert.equal((await mgr.action('ticket.type.save', { ...base, price_cents: 25000, fmv_cents: 9000 })).json.error, 'Enter the fair market value first', 'how it was worked out, too');
  ok(await mgr.action('permission.member.set', { user_id: staff.id, grant: [], deny: ['money'] }));
  assert.equal((await staff.client.action('ticket.type.save', { ...base, price_cents: 25000, fmv_cents: 9000, fmv_note: 'Dinner from the caterer' })).status, 403);
  general = ok(await treasurer.action('ticket.type.save', { ...base, price_cents: 25000, fmv_cents: 9000, fmv_note: 'Dinner from the caterer: $90 a plate' })).type;
  table = ok(await treasurer.action('ticket.type.save', { gathering_id: gala.id, name: 'Table of 4', seats_per: 4, price_cents: 20000, fmv_cents: 9000, fmv_note: 'Dinner' })).type;
  // Saved again without a price (the desk editing its name): kept.
  ok(await staff.client.action('ticket.type.save', { gathering_id: gala.id, id: general.id, name: 'Dinner', max_per_order: 10 }));
  const t = await one('select * from ticket_types where id = $1', [general.id]);
  assert.deepEqual([t.price_cents, t.fmv_cents], [25000, 9000]);
  assert.equal((await one('select slate from gatherings where id = $1', [gala.id])).slate, DEFAULT_SLATE, 'the first paid kind puts the event on a slate');
  // The free kind the gala started with ("General").
  free = await one(`select * from ticket_types where gathering_id = $1 and price_cents = 0 and not walk_in`, [gala.id]);
  const log = await rows(`select payload from events where workspace_id = $1 and entity_type = 'ticket_type' and entity_id = $2`, [ws, general.id]);
  assert.ok(log.some((e) => JSON.parse(JSON.stringify(e.payload)).fmv_cents === 9000), 'the fair value is in the log');
});

const page = async () => {
  const r = await hit('/site/events/spring-gala-dinner');
  assert.equal(r.status, 200);
  return { key: /name="client_key" value="([^"]+)"/.exec(r.text)?.[1], text: r.text };
};
const buy = (extra = {}, qty = { [general.id]: 2 }) => send('tickets', {
  gathering_id: gala.id, first_name: 'Pat', last_name: 'Buyer', email: 'pat.buyer@example.org',
  address: '100 Example St', city: 'Exampleton', postal_code: 'V0V 0V0',
  ...Object.fromEntries(Object.entries(qty).map(([k, v]) => [`qty_${k}`, String(v)])), ...extra,
}, { headers: { accept: 'application/json' } });

let pat;
test('the website order: card only, seats held past Stripe’s page, matched by email only, no tag; the declaration only with a contribution', async () => {
  const p = await page();
  assert.match(p.text, /\$250/, 'the price is on the page');
  assert.match(p.text, /name="declaration"/);
  // The same phone on someone else: never matched by phone or name for money.
  const other = await mgr.createPerson('Pat Buyer', { phone: '604-555-0142', email: 'someone.else@example.org' });
  assert.equal((await buy({ client_key: p.key, phone: '604-555-0142' })).json.field, 'declaration');
  // A contribution is kept with the contributor's address, as a donation is.
  assert.equal((await buy({ client_key: p.key, phone: '604-555-0142', declaration: 'on', address: '' })).json.field, 'address');
  assert.equal((await buy({ client_key: p.key, phone: '604-555-0142', declaration: 'on', postal_code: '' })).json.field, 'postal_code');
  assert.match(p.text, /name="address"/, 'the address is asked on the page');
  const r = await buy({ client_key: p.key, phone: '604-555-0142', declaration: 'on' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.checkout_url, 'off to pay');
  const act = await one(`select * from site_actions where workspace_id = $1 and kind = 'ticket' order by created_at desc limit 1`, [ws]);
  assert.ok(act, 'kept as a ticket, a money form');
  pat = await one('select * from persons where id = $1', [act.person_id]);
  assert.notEqual(pat.id, other.id);
  assert.ok(!JSON.stringify(pat.tags || []).includes('Website'), 'no tag');
  const co = await one('select * from stripe_checkouts where id = $1', [act.checkout_id]);
  assert.equal(co.kind, 'ticket');
  assert.equal(co.amount_cents, 50000);
  assert.equal(co.contribution_cents, 32000);
  assert.equal(co.fmv_cents, 18000);
  const req = typeof co.request === 'string' ? JSON.parse(co.request) : co.request;
  assert.deepEqual(req.payment_method_types, ['card']);
  assert.equal(req.allow_promotion_codes, false);
  assert.match(req.success_url, /\/events\/spring-gala-dinner\/thanks\?s=\{CHECKOUT_SESSION_ID\}$/);
  assert.equal(req.metadata.base_kind, 'ticket');
  const o = await orderOf(co.order_id);
  assert.equal(o.status, 'held');
  assert.deepEqual([o.total_cents, o.fmv_cents, o.contribution_cents], [50000, 18000, 32000]);
  const seats = await seatsOf(o.id);
  assert.equal(seats.length, 2);
  assert.ok(seats.every((t) => t.status === 'held' && t.price_cents === 25000 && t.fmv_cents === 9000));
  const holdMs = new Date(seats[0].held_until).getTime() - Number(req.expires_at) * 1000;
  assert.equal(holdMs, 10 * 60 * 1000, 'the hold outlasts Stripe’s page by 10 minutes');
  const job = await one(`select * from jobs where workspace_id = $1 and kind = 'gathering.releaseHold' and payload->>'order_id' = $2`, [ws, o.id]);
  assert.ok(job, 'one release queued for the hold’s end');
  assert.equal(new Date(job.run_at).getTime(), new Date(seats[0].held_until).getTime());
  // Held seats count for the room while the hold runs.
  assert.equal(ok(await mgr.get(`/api/gatherings/${gala.id}`)).gathering.issued, 2);
  // No email until it's paid.
  assert.ok(!emails.some((e) => JSON.stringify(e.to).includes('pat.buyer@example.org')));
  // Without an email: refused before anything.
  assert.equal((await buy({ email: '', phone: '604-555-0199', declaration: 'on' })).json.field, 'email');
});

test('the visitor’s limit is on the contribution part only; at 0 there is no declaration and no limit', async () => {
  const big = ok(await treasurer.action('ticket.type.save', { gathering_id: gala.id, name: 'Patron', price_cents: 200000, fmv_cents: 0, fmv_note: 'No dinner' })).type;
  const over = await buy({ declaration: 'on', email: 'big.giver@example.org' }, { [big.id]: 1 });
  assert.equal(over.status, 400);
  assert.match(over.json.error, /limit/);
  const fair = ok(await treasurer.action('ticket.type.save', { gathering_id: gala.id, name: 'Dinner only', price_cents: 9000, fmv_cents: 9000, fmv_note: 'At cost' })).type;
  const r = await buy({ email: 'at.cost@example.org' }, { [fair.id]: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const co = await one(`select * from stripe_checkouts where workspace_id = $1 and kind = 'ticket' order by created_at desc limit 1`, [ws]);
  assert.equal(co.contribution_cents, 0);
  assert.equal(JSON.parse(JSON.stringify(co.declaration)).none, 'no contribution part');
  await treasurer.action('ticket.type.stop', { id: big.id });
});

const coOfOrder = (orderId) => one('select * from stripe_checkouts where order_id = $1', [orderId]);
const patOrder = async () => one(`select o.* from ticket_orders o where o.person_id = $1 order by created_at limit 1`, [pat.id]);

test('paid: tickets issued, the contribution part a gift on the event’s slate, its email; a repeat lands once', async () => {
  const o = await patOrder();
  const co = await coOfOrder(o.id);
  const [landed] = await fake.pay(co.session_id);
  assert.equal(landed.status, 200, JSON.stringify(landed.body));
  assert.match(landed.body.result, /tickets issued, contribution recorded/);
  const after = await orderOf(o.id);
  assert.equal(after.status, 'paid');
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'issued' && !t.held_until));
  const gift = await one('select * from gifts where id = $1', [after.gift_id]);
  assert.equal(gift.amount_cents, 32000, 'the contribution part only');
  assert.equal(gift.slate, DEFAULT_SLATE);
  assert.equal(gift.method, 'card');
  const attrs = typeof gift.attrs === 'string' ? JSON.parse(gift.attrs) : gift.attrs;
  assert.equal(attrs.source, 'ticket');
  assert.equal(attrs.order_id, o.id);
  assert.equal(attrs.declaration.text, TICKET_DECLARATION);
  const pay = await one('select * from stripe_payments where id = $1', [after.payment_id]);
  assert.deepEqual([pay.kind, pay.amount_cents, pay.contribution_cents, pay.order_id], ['ticket', 50000, 32000, o.id]);
  // The same payment, sent again as a new event (Stripe's retry): nothing more.
  const again = await fake.send('checkout.session.completed', fake.complete(co.session_id));
  assert.equal(again.body.result, 'already recorded');
  assert.equal((await rows('select id from gifts where person_id = $1 and deleted_at is null', [pat.id])).length, 1);
  await jobs();
  const mail = emails.find((e) => (Array.isArray(e.to) ? e.to : [e.to]).includes('pat.buyer@example.org'));
  assert.ok(mail, 'the ticket email, once paid');
  // "Can't come" on a paid order: a request to the desk, the places kept.
  const code = /\/t\/([A-Za-z0-9_-]{22})/.exec(`${mail.text} ${mail.html}`)?.[1];
  assert.ok(code, 'the order’s link is in the email');
  const seat = (await seatsOf(o.id))[0];
  for (let i = 0; i < 2; i += 1) {
    const r = await hit(`/site/t/${code}`, { method: 'POST', form: { do: 'cancel', ticket: seat.id } });
    assert.equal(r.status, 303);
    assert.match(r.location, /done=asked$/);
  }
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'issued'), 'the desk refunds, not the page');
  assert.equal((await mgr.action('ticket.cancel', { ticket_id: seat.id })).json.error, 'A paid ticket is refunded by the desk, not cancelled');
  assert.equal((await mgr.action('ticket.order.cancel', { order_id: o.id })).status, 409);
  const asks = await rows(`select * from door_requests where workspace_id = $1 and person_id = $2`, [ws, pat.id]);
  assert.equal(asks.length, 1, 'one request, however often they ask');
  assert.match(asks[0].note, /asks for a refund/);
  assert.match((await hit(`/site/t/${code}?done=asked`)).text, /be in touch about your refund/);
  // The receipt is for the gift: the contribution part only.
  const rc = await one('select * from receipts where gift_id = $1', [gift.id]);
  if (rc) assert.equal(rc.amount_cents ?? gift.amount_cents, 32000);
});

test('nothing above fair value: no gift and no receipt', async () => {
  const o = await one(`select o.* from ticket_orders o join persons p on p.id = o.person_id where p.email = 'at.cost@example.org'`);
  const co = await coOfOrder(o.id);
  await fake.pay(co.session_id);
  const after = await orderOf(o.id);
  assert.equal(after.status, 'paid');
  assert.equal(after.gift_id, null);
  assert.equal((await rows('select id from gifts where person_id = $1', [o.person_id])).length, 0);
});

const freshOrder = async (email, qty = { [general.id]: 1 }) => {
  const r = await buy({ email, declaration: 'on', first_name: email.split('.')[0] }, qty);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const o = await one(`select o.* from ticket_orders o join persons p on p.id = o.person_id where p.email = $1 order by o.created_at desc limit 1`, [email]);
  return { o, co: await coOfOrder(o.id) };
};

test('Stripe collected a different amount: tickets issued, no gift, flagged', async () => {
  const { o, co } = await freshOrder('odd.amount@example.org');
  const s = fake.complete(co.session_id);
  const r = await fake.send('checkout.session.completed', { ...s, amount_total: 20000 });
  assert.match(r.body.result, /amount differs/);
  const after = await orderOf(o.id);
  assert.equal(after.status, 'paid');
  assert.equal(after.flag, 'amount_differs');
  assert.equal(after.gift_id, null);
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'issued'));
});

test('the page expired: its seats let go; a retry holds them again, or says they’re sold out; the hold’s end lets go too', async () => {
  const { o, co } = await freshOrder('slow.payer@example.org');
  const r = await fake.expire(co.session_id);
  assert.match(r.body.result, /checkout expired: 1 held ticket let go/);
  assert.equal((await orderOf(o.id)).status, 'released');
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'released'));
  // Made afresh (as a retry does after Stripe said no): held again.
  await db.query(`update stripe_checkouts set status = 'failed', session_id = null where id = $1`, [co.id]);
  await runAction(db, { workspaceId: ws, actorId: null, action: 'site.form.tickets' }, (tx, emit) => retryCheckout(tx, { workspaceId: ws }, co.id, emit));
  assert.equal((await orderOf(o.id)).status, 'held');
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'held' && new Date(t.held_until) > new Date()));
  // The hold's end: the job lets them go.
  await db.query(`update tickets set held_until = now() - interval '1 minute' where order_id = $1`, [o.id]);
  await db.query(`update jobs set run_at = now() - interval '1 minute' where kind = 'gathering.releaseHold' and payload->>'order_id' = $1 and status = 'pending'`, [o.id]);
  await jobs();
  assert.equal((await orderOf(o.id)).status, 'released');
  // No room any more: a retry says so.
  const cap = (await one('select s.capacity from shifts s join gatherings g on g.shift_id = s.id where g.id = $1', [gala.id])).capacity;
  const taken = Number((await one(`select count(*)::int as n from tickets where gathering_id = $1 and (status in ('issued','checked_in') or (status = 'held' and held_until > now()))`, [gala.id])).n);
  await db.query('update shifts set capacity = $2 where id = (select shift_id from gatherings where id = $1)', [gala.id, taken]);
  await db.query(`update stripe_checkouts set status = 'failed', session_id = null where id = $1`, [co.id]);
  await assert.rejects(
    runAction(db, { workspaceId: ws, actorId: null, action: 'site.form.tickets' }, (tx, emit) => retryCheckout(tx, { workspaceId: ws }, co.id, emit)),
    /Those tickets are sold out/,
  );
  await db.query('update shifts set capacity = $2 where id = (select shift_id from gatherings where id = $1)', [gala.id, cap]);
});

test('paid after the seats were let go: issued if there’s room; refunded if not, with its own key and words', async () => {
  const late = await freshOrder('late.payer@example.org');
  await fake.expire(late.co.session_id);
  const r = await fake.pay(late.co.session_id);
  assert.match(r[0].body.result, /tickets issued/);
  assert.equal((await orderOf(late.o.id)).status, 'paid');

  const full = await freshOrder('too.late@example.org');
  await fake.expire(full.co.session_id);
  const taken = Number((await one(`select count(*)::int as n from tickets where gathering_id = $1 and (status in ('issued','checked_in') or (status = 'held' and held_until > now()))`, [gala.id])).n);
  const cap = (await one('select s.capacity from shifts s join gatherings g on g.shift_id = s.id where g.id = $1', [gala.id])).capacity;
  await db.query('update shifts set capacity = $2 where id = (select shift_id from gatherings where id = $1)', [gala.id, taken]);
  const before = emails.length;
  const r2 = await fake.pay(full.co.session_id);
  assert.match(r2[0].body.result, /refunding/);
  await jobs();
  const pi = fake.sessions.get(full.co.session_id).payment_intent;
  const refund = fake.refunds.find((x) => x.payment_intent === pi);
  assert.ok(refund, 'refunded through Stripe by the job');
  assert.equal(refund.metadata?.why, 'sold_out');
  const call = fake.calls.find((c) => c.method === 'POST' && c.path === '/v1/refunds' && c.params.payment_intent === pi);
  assert.match(String(call.idem), /^base-refund-sold_out-/, 'its own key');
  const p = await one('select * from stripe_payments where payment_intent = $1', [pi]);
  assert.equal(p.status, 'refunded');
  assert.equal(p.refund_reason, 'sold_out');
  assert.equal(p.gift_id, null);
  const mail = emails.slice(before).find((e) => /refunded/.test(e.subject));
  assert.ok(mail && /no room left/.test(mail.text), 'the sold-out words');
  await db.query('update shifts set capacity = $2 where id = (select shift_id from gatherings where id = $1)', [gala.id, cap]);
});

test('over the limit when it lands: no gift, the seats let go, the whole order refunded as the over-limit refund (D2)', async () => {
  const { o, co } = await freshOrder('near.limit@example.org', { [general.id]: 1 });
  // The desk logged a big gift for them meanwhile.
  ok(await mgr.action('gift.log', { person_id: o.person_id, amount_cents: await almostAll(o.person_id, 10000), date: today }));
  const before = emails.length;
  const [r] = await fake.pay(co.session_id);
  assert.match(r.body.result, /over_limit/);
  const after = await orderOf(o.id);
  assert.equal(after.status, 'over_limit');
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'released'), 'its seats let go at once');
  assert.equal((await rows('select id from gifts where person_id = $1', [o.person_id])).length, 1, 'only the desk’s gift');
  await jobs();
  const pi = fake.sessions.get(co.session_id).payment_intent;
  const refund = fake.refunds.find((x) => x.payment_intent === pi);
  assert.ok(refund);
  assert.equal((await one('select status from stripe_payments where payment_intent = $1', [pi])).status, 'refunded');
  const mail = emails.slice(before).find((e) => /refunded/.test(e.subject));
  assert.ok(mail && /tickets are cancelled/.test(mail.text), 'the over-limit email speaks of tickets');
});

test('refunds: the desk’s, with its own key, the gift void and the tickets refunded once; partial refunds and disputes flag the order', async () => {
  const { o, co } = await freshOrder('desk.refund@example.org');
  await fake.pay(co.session_id);
  const paid = await orderOf(o.id);
  assert.equal((await staff.client.action('ticket.order.refund', { order_id: o.id })).status, 403, 'not for someone kept out of money');
  ok(await treasurer.action('ticket.order.refund', { order_id: o.id }));
  assert.equal((await treasurer.action('ticket.order.refund', { order_id: o.id })).json.error, 'A refund is already on its way');
  await jobs();
  const pi = fake.sessions.get(co.session_id).payment_intent;
  const p = await one('select * from stripe_payments where payment_intent = $1', [pi]);
  assert.equal(p.status, 'refunded');
  assert.ok((await one('select deleted_at from gifts where id = $1', [paid.gift_id])).deleted_at, 'the gift is void');
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'refunded'));
  assert.equal((await orderOf(o.id)).status, 'refunded');
  // Stripe's charge.refunded that follows: nothing left to do.
  const r = await fake.send('charge.refunded', { id: fake.chargeOf(pi), object: 'charge', payment_intent: pi, amount: 25000, amount_refunded: 25000, refunds: { data: [] } });
  assert.equal(r.body.result, 'already recorded');

  const part = await freshOrder('part.refund@example.org');
  await fake.pay(part.co.session_id);
  const pi2 = fake.sessions.get(part.co.session_id).payment_intent;
  await fake.refund(pi2, 1000);
  assert.equal((await orderOf(part.o.id)).flag, 'partly_refunded');
  assert.ok((await seatsOf(part.o.id)).every((t) => t.status === 'issued'), 'tickets unchanged');

  const disp = await freshOrder('disputer@example.org');
  await fake.pay(disp.co.session_id);
  const pi3 = fake.sessions.get(disp.co.session_id).payment_intent;
  await fake.dispute(pi3, 'created', { id: 'dp_tickets_1' });
  assert.equal((await orderOf(disp.o.id)).flag, 'disputed');
  assert.ok((await seatsOf(disp.o.id)).every((t) => t.status === 'issued'), 'still valid while disputed');
  await fake.dispute(pi3, 'lost', { id: 'dp_tickets_1' });
  assert.ok((await seatsOf(disp.o.id)).every((t) => t.status === 'cancelled'), 'lost: cancelled');
  assert.equal((await orderOf(disp.o.id)).flag, 'dispute_lost');
});

test('the desk records a cheque on its day and the event’s slate; cash only with no contribution; over the limit is flagged, not refused', async () => {
  const p = await mgr.createPerson('Chris Cheque', { email: 'chris.cheque@example.org' });
  const lines = [{ type_id: general.id, units: 1 }];
  const cash = await treasurer.action('ticket.order.record', { gathering_id: gala.id, person_id: p.id, lines, method: 'cash', paid_on: today });
  assert.equal(cash.status, 409);
  assert.match(cash.json.error, /Cash is only for tickets with no contribution part/);
  assert.equal((await treasurer.action('ticket.order.record', { gathering_id: gala.id, person_id: p.id, lines, method: 'cheque', paid_on: '2999-01-01' })).json.field, 'paid_on');
  const day = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const r = ok(await treasurer.action('ticket.order.record', { gathering_id: gala.id, person_id: p.id, lines, method: 'cheque', paid_on: day }));
  assert.equal(r.contribution_cents, 16000);
  const gift = await one('select * from gifts where id = $1', [r.gift_id]);
  assert.deepEqual([gift.amount_cents, gift.method, gift.slate, String(gift.date instanceof Date ? gift.date.toISOString() : gift.date).slice(0, 10)], [16000, 'cheque', DEFAULT_SLATE, day]);
  const o = await orderOf(r.order_id);
  assert.deepEqual([o.status, o.method, o.source], ['paid', 'cheque', 'desk']);
  // Over the limit: kept, the gift flagged for the treasurer.
  ok(await mgr.action('gift.log', { person_id: p.id, amount_cents: await almostAll(p.id, 10000), date: today }));
  const r2 = ok(await treasurer.action('ticket.order.record', { gathering_id: gala.id, person_id: p.id, lines, method: 'etransfer', paid_on: today }));
  assert.equal((await one('select flagged from gifts where id = $1', [r2.gift_id])).flagged, true);
  // The slate can't move once a ticket is paid for.
  assert.equal((await mgr.action('gathering.edit', { id: gala.id, slate: 'school_board' })).status, 409);
  // A desk refund of a cheque: taken back in the books.
  ok(await treasurer.action('ticket.order.refund', { order_id: r.order_id }));
  assert.ok((await one('select deleted_at from gifts where id = $1', [r.gift_id])).deleted_at);
});

test('money only for those who see it; contributions.csv for the financial agent', async () => {
  const att = ok(await mgr.get(`/api/gatherings/${gala.id}/attendees`)).attendees;
  assert.ok(att.some((a) => a.paid === true && a.order_total_cents > 0));
  const staffAtt = ok(await staff.client.get(`/api/gatherings/${gala.id}/attendees`)).attendees;
  assert.ok(staffAtt.length && staffAtt.every((a) => !('order_total_cents' in a) && !('paid' in a) && !('method' in a)), 'no money for someone kept out of it');
  assert.equal((await staff.client.get(`/api/gatherings/${gala.id}/money`)).status, 403);
  assert.equal((await staff.client.get(`/api/gatherings/${gala.id}/contributions.csv`)).status, 403);
  const m = ok(await treasurer.get(`/api/gatherings/${gala.id}/money`));
  assert.ok(m.totals.gross_cents > 0 && m.totals.contribution_cents > 0 && m.totals.fmv_cents > 0);
  assert.ok(m.totals.over_limit >= 1);
  assert.ok(m.orders.some((o) => o.method === 'cheque'));
  const csv = await app.request(`/api/gatherings/${gala.id}/contributions.csv`, { headers: { cookie: treasurer.cookie } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const text = await csv.text();
  assert.match(text, /Date,Buyer,Address,City,Postal code,Email,Tickets,Price,Fair market value,Contribution,Gift,Receipt,Payment status,Method,Declaration made/);
  assert.match(text, /pat\.buyer@example\.org/);
  assert.match(text, /500\.00,180\.00,320\.00/);
  // The website's money forms: a paid ticket is one.
  const { MONEY_KINDS } = await import('../ext/webdid/words.js');
  assert.ok(MONEY_KINDS.has('ticket'));
});

test('called off with "Refund everyone": each card order refunded with its own key and words', async () => {
  const { o, co } = await freshOrder('cancel.refund@example.org');
  await fake.pay(co.session_id);
  const before = emails.length;
  const r = ok(await mgr.action('gathering.cancel', { id: gala.id, refund: 'all', note: 'The hall flooded.' }));
  assert.ok(r.refunding >= 1);
  await jobs();
  const pi = fake.sessions.get(co.session_id).payment_intent;
  const p = await one('select * from stripe_payments where payment_intent = $1', [pi]);
  assert.equal(p.status, 'refunded');
  assert.equal(p.refund_reason, 'event_cancelled');
  assert.ok((await seatsOf(o.id)).every((t) => t.status === 'refunded'));
  const mail = emails.slice(before).find((e) => /refunded/.test(e.subject) && /cancelled/.test(e.text));
  assert.ok(mail, 'the event-cancelled words');
});

test('nothing the server runs stands in for the declaration’s confirmation', () => {
  const walk = (dir) => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true }).flatMap((d) => {
    if (d.name === 'test' || d.name === 'node_modules') return [];
    return d.isDirectory() ? walk(`${dir}${d.name}/`) : d.name.endsWith('.js') ? [`${dir}${d.name}`] : [];
  });
  const users = walk('../').filter((f) => readFileSync(new URL(f, import.meta.url), 'utf8').includes('confirmDeclarationForTests'));
  assert.deepEqual(users, ['../ext/gatherings/switch.js'], 'only defined, never called, by the server');
});
