// What each online payment remembers for a month's total (ext/payments:
// sql.js, apply.js, refunds.js, processed.js), against a stand-in Stripe
// (fake-stripe.js). Its mode — test or live — is its checkout's, for a gift
// once, each month of a monthly gift and an event's tickets. When money first
// went back is kept once and never moved: a refund Stripe tells us of, the
// refund base.win makes itself when a payment lands over the limit, the
// desk's refund of an event order, and a lost dispute; a later refund, a
// repeat from Stripe and a treasurer's "Got it" leave the time alone. Old
// rows take their checkout's mode at start-up, once; a row with no checkout
// stays not known, and a checkout in another campaign gives nothing. The
// desk's own read of test or live is as it was. The reader adds a campaign's
// payments up by month — a March refund of a February payment is March's —
// with live, test and not known apart, over-limit payments apart, and no
// other campaign's rows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { campaign, send } from './site-helpers.js';
import { Client } from './helpers.js';
import { app } from '../index.js';
import { runAction } from '../lib/events.js';
import { runDueJobs } from '../lib/jobs.js';
import { campaignDay } from '../lib/gifts.js';
import { prepareCheckout, openCheckout } from '../ext/payments/index.js';
import { sql, FILL_MODE } from '../ext/payments/sql.js';
import { insertPayment } from '../ext/payments/apply.js';
import { bootstrap } from '../db/schema.js';
import { processedByMonth } from '../ext/payments/processed.js';
import { confirmDeclarationForTests } from '../ext/gatherings/switch.js';
import { startFakeStripe } from './fake-stripe.js';

const SECRET = 'whsec_processed_test_secret';
// Made-up keys: the stand-in takes any, and only the prefix says the mode.
const TEST_KEY = 'sk_test_processed_0123';
const LIVE_KEY = 'sk_live_processed_0123';
const ENV = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_BASE', 'RESEND_API_KEY', 'MAIL_FROM', 'BASE_PUBLIC_URL'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const tag = Math.random().toString(36).slice(2, 8);
const mail = (who) => `${who}.processed.${tag}@example.org`;
const today = campaignDay(new Date(), 'America/Vancouver');
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();

let db, fake, mgr, wsId, ticketOrder;

const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const one = async (text, params) => (await db.query(text, params)).rows[0];
const deliver = async (raw, headers) => {
  const r = await app.request('/stripe/webhook', { method: 'POST', headers, body: raw });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const withKey = async (key, fn) => {
  const was = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = key;
  try { return await fn(); } finally { process.env.STRIPE_SECRET_KEY = was; }
};
const donor = (first) => mgr.createPerson(`${first} Example`, { email: mail(first.toLowerCase()), address: '100 Example St', city: 'Exampleton', postal: 'V0V 0V0' });
// The site's form handler, as payments.test.js stands in for it.
const open = async (personId, opts = {}) => {
  const ctx = { workspaceId: wsId };
  const { result: co } = await runAction(db, { workspaceId: wsId, actorId: null, action: 'site.form.donate' }, (tx, emit) => prepareCheckout(tx, ctx, {
    personId, kind: 'donation', amountCents: 5000, cadence: 'once', slate: null, declaration: true,
    successUrl: 'https://site.example.org/donate?sent=donate&session={CHECKOUT_SESSION_ID}', cancelUrl: 'https://site.example.org/donate', metadata: {}, ...opts,
  }, emit));
  return openCheckout(db, ctx, co.id, { action: 'site.form.donate' });
};
const piOf = (r) => fake.sessions.get(r.session_id).payment_intent;
const paymentOf = (where, v) => one(`select * from stripe_payments where workspace_id = $1 and ${where} = $2`, [wsId, v]);
const jobs = async () => { for (let i = 0; i < 4; i += 1) await runDueJobs(db, { workspaceId: wsId }); };
const ms = (v) => new Date(v).getTime();
const recent = (v) => v != null && Math.abs(Date.now() - ms(v)) < 5 * 60 * 1000;
// A stamp made just now is put back 40 days, so a write that moved it to
// now would show.
const putBack = async (id, col) => {
  await db.query(`update stripe_payments set ${col} = ${col} - interval '40 days' where id = $1`, [id]);
  const at = (await one(`select ${col} as at from stripe_payments where id = $1`, [id])).at;
  assert.ok(!recent(at));
  return ms(at);
};
const stampOf = async (id, col) => ms((await one(`select ${col} as at from stripe_payments where id = $1`, [id])).at);
// Another campaign on the same server, made once, and a checkout of its own
// (put in directly: it only has to be there).
let elsewhere;
const otherCampaign = async () => {
  if (elsewhere) return elsewhere;
  const c = new Client();
  const ws = (await c.signup({ workspaceName: `Elsewhere ${tag}`, email: mail('elsewhere'), jurisdiction: 'bc-municipal' })).json.workspace.id;
  const checkout = randomUUID();
  await db.query(
    `insert into stripe_checkouts (id, workspace_id, kind, cadence, amount_cents, declaration, mode) values ($1, $2, 'donation', 'once', 1000, '{}', 'live')`,
    [checkout, ws],
  );
  elsewhere = { ws, checkout };
  return elsewhere;
};

before(async () => {
  let m;
  ({ db, mgr: m, ws: wsId } = await campaign(`Processed ${tag}`));
  mgr = m;
  ok(await mgr.get('/api/site'));
  for (const k of ENV) delete process.env[k];
  fake = await startFakeStripe({ secret: SECRET, deliver });
  Object.assign(process.env, { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: fake.url });
});

after(async () => {
  confirmDeclarationForTests(false);
  await fake?.close();
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('a payment keeps its checkout’s mode: a gift once, each month of a monthly gift, an event’s tickets; a test checkout gives test', async () => {
  const p = await donor('Mode');
  const t = await open(p.id, { amountCents: 2000 });
  await fake.pay(t.session_id);
  assert.equal((await paymentOf('session_id', t.session_id)).mode, 'test', 'made with a test key');

  const live = await withKey(LIVE_KEY, async () => {
    const once = await open(p.id, { amountCents: 2100 });
    await fake.pay(once.session_id);
    const monthly = await open(p.id, { cadence: 'monthly', amountCents: 1500 });
    await fake.pay(monthly.session_id);
    return { once, monthly };
  });
  assert.equal((await one('select mode from stripe_checkouts where id = $1', [live.once.id])).mode, 'live');
  assert.equal((await paymentOf('session_id', live.once.session_id)).mode, 'live', 'a gift once');
  const sub = fake.sessions.get(live.monthly.session_id).subscription;
  // The next month comes when the server holds a test key again: the mode is
  // the checkout's, not today's key.
  const next = await fake.invoice(sub);
  assert.equal(next.body.result, 'month’s gift recorded');
  const months = (await db.query('select mode, invoice_id from stripe_payments where workspace_id = $1 and subscription_id = $2', [wsId, sub])).rows;
  assert.equal(months.length, 2);
  assert.ok(months.every((m) => m.invoice_id && m.mode === 'live'), 'each month’s invoice');

  // An event's tickets (ext/gatherings money.js lands them through the same insert).
  ok(await mgr.action('workspace.gatherings', { on: true }));
  confirmDeclarationForTests(true);
  ok(await mgr.action('workspace.ticketsPaid', { on: true }));
  const gala = ok(await mgr.action('gathering.create', {
    title: 'Spring gala dinner', type: 'gala', slug: `gala-${tag}`, starts_at: soon(24 * 12), ends_at: soon(24 * 12 + 4), capacity: 30, location: '100 Example Hall Rd',
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: gala.id, on: true }));
  const kind = ok(await mgr.action('ticket.type.save', { gathering_id: gala.id, name: 'Dinner', price_cents: 12000, fmv_cents: 9000, fmv_note: 'Dinner from the caterer' })).type;
  const r = await send('tickets', {
    gathering_id: gala.id, first_name: 'Tia', last_name: 'Example', email: mail('tia'), declaration: 'on',
    address: '100 Example St', city: 'Exampleton', postal_code: 'V0V 0V0', [`qty_${kind.id}`]: '1',
  }, { headers: { accept: 'application/json' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const co = await one(`select * from stripe_checkouts where workspace_id = $1 and kind = 'ticket' order by created_at desc limit 1`, [wsId]);
  const [landed] = await fake.pay(co.session_id);
  assert.match(landed.body.result, /tickets issued/);
  const pay = await paymentOf('session_id', co.session_id);
  assert.deepEqual([pay.kind, pay.amount_cents, pay.mode], ['ticket', 12000, 'test']);
  assert.deepEqual([pay.refunded_at, pay.dispute_lost_at], [null, null], 'nothing has gone back');
  ticketOrder = { id: co.order_id, paymentId: pay.id, pi: fake.sessions.get(co.session_id).payment_intent };
});

test('a refund Stripe tells us of: its time is kept once; a later refund, a repeat and "Got it" do not move it', async () => {
  const p = await donor('Refund');
  const r = await open(p.id, { amountCents: 5000 });
  await fake.pay(r.session_id);
  let pay = await paymentOf('session_id', r.session_id);
  assert.equal(pay.refunded_at, null, 'paid: nothing has gone back');
  assert.equal((await fake.refund(piOf(r), 1000)).body.result, 'partly refunded: flagged for the treasurer');
  pay = await paymentOf('id', pay.id);
  assert.ok(recent(pay.refunded_at), 'when the first part went back');
  const first = await putBack(pay.id, 'refunded_at');
  // The rest goes back: the time is still the first one.
  assert.equal((await fake.refund(piOf(r))).body.result, 'refunded: the gift is void');
  pay = await paymentOf('id', pay.id);
  assert.deepEqual([pay.status, pay.refunded_cents, ms(pay.refunded_at)], ['refunded', 5000, first]);
  ok(await mgr.action('payment.ack', { id: pay.id }));
  pay = await paymentOf('id', pay.id);
  assert.ok(pay.acknowledged_at && recent(pay.updated_at), 'Got it is a later write');
  assert.equal(ms(pay.refunded_at), first, 'and leaves the time alone');
  assert.equal(pay.dispute_lost_at, null);
});

test('the refund base.win makes itself, over the limit: its time is kept; Stripe’s event after it and "Got it" do not move it', async () => {
  const p = await donor('Over');
  const r = await open(p.id, { amountCents: 50000 });
  // Meanwhile the desk logs gifts from the same person.
  for (const cents of [100000, 30000]) ok(await mgr.action('gift.log', { person_id: p.id, amount_cents: cents, date: today }));
  const [landed] = await fake.pay(r.session_id);
  assert.equal(landed.body.result, 'over_limit');
  let pay = await paymentOf('session_id', r.session_id);
  assert.deepEqual([pay.status, pay.over_limit, pay.refunded_at], ['over_limit', true, null]);
  await jobs();
  pay = await paymentOf('id', pay.id);
  assert.deepEqual([pay.status, pay.refunded_cents], ['refunded', 50000]);
  assert.ok(recent(pay.refunded_at), 'the job’s own write keeps the time');
  const first = await putBack(pay.id, 'refunded_at');
  // Stripe's charge.refunded follows: already recorded, nothing written.
  const again = await fake.send('charge.refunded', { id: fake.chargeOf(piOf(r)), object: 'charge', payment_intent: piOf(r), amount: 50000, amount_refunded: 50000, refunded: true });
  assert.equal(again.body.result, 'already recorded');
  await jobs();
  ok(await mgr.action('payment.ack', { id: pay.id }));
  assert.equal(await stampOf(pay.id, 'refunded_at'), first);
});

test('the desk’s refund of an event order: its time is kept by the job that makes it', async () => {
  assert.ok(ticketOrder, 'the tickets paid for above');
  ok(await mgr.action('ticket.order.refund', { order_id: ticketOrder.id }));
  await jobs();
  const pay = await paymentOf('id', ticketOrder.paymentId);
  assert.deepEqual([pay.status, pay.refunded_cents, pay.refund_reason], ['refunded', 12000, 'desk']);
  assert.ok(recent(pay.refunded_at));
  const first = await putBack(pay.id, 'refunded_at');
  const again = await fake.send('charge.refunded', { id: fake.chargeOf(ticketOrder.pi), object: 'charge', payment_intent: ticketOrder.pi, amount: 12000, amount_refunded: 12000, refunded: true });
  assert.equal(again.body.result, 'already recorded');
  assert.equal(await stampOf(pay.id, 'refunded_at'), first);
});

test('a lost dispute: its time is kept once; opened or won keeps none; a repeat and "Got it" do not move it', async () => {
  const p = await donor('Dispute');
  const won = await open(p.id, { amountCents: 4000 });
  await fake.pay(won.session_id);
  await fake.dispute(piOf(won), 'created', { id: `dp_won_${tag}` });
  assert.equal((await paymentOf('session_id', won.session_id)).dispute_lost_at, null, 'opened: nothing lost yet');
  assert.equal((await fake.dispute(piOf(won), 'won', { id: `dp_won_${tag}` })).body.result, 'dispute won');
  assert.equal((await paymentOf('session_id', won.session_id)).dispute_lost_at, null, 'won: the money stayed');

  const lost = await open(p.id, { amountCents: 4100 });
  await fake.pay(lost.session_id);
  await fake.dispute(piOf(lost), 'created', { id: `dp_lost_${tag}` });
  assert.equal((await fake.dispute(piOf(lost), 'lost', { id: `dp_lost_${tag}` })).body.result, 'dispute lost: the gift is void');
  let pay = await paymentOf('session_id', lost.session_id);
  assert.deepEqual([pay.status, pay.dispute_cents, pay.refunded_at], ['dispute_lost', 4100, null]);
  assert.ok(recent(pay.dispute_lost_at));
  const first = await putBack(pay.id, 'dispute_lost_at');
  // Stripe says it again, as a new event.
  await fake.dispute(piOf(lost), 'lost', { id: `dp_lost_${tag}` });
  ok(await mgr.action('payment.ack', { id: pay.id }));
  pay = await paymentOf('id', pay.id);
  assert.ok(pay.acknowledged_at);
  assert.equal(ms(pay.dispute_lost_at), first);
});

// A row put in directly, as a fixture or an older build would: none of the
// three new columns named.
const insertOld = async (ws, o = {}) => {
  const id = randomUUID();
  const row = {
    id, workspace_id: ws, kind: 'donation', cadence: 'once', amount_cents: 1000, paid_at: `${o.paid_on || '2031-02-10'}T20:00:00Z`,
    paid_on: '2031-02-10', status: 'paid', ...o,
  };
  const cols = Object.keys(row);
  await db.query(`insert into stripe_payments (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((c) => row[c]));
  return id;
};

test('old rows at start-up: one with its checkout takes the checkout’s mode; one without stays not known; a second run changes nothing', async () => {
  assert.ok(sql.includes(FILL_MODE), 'part of what every start runs');
  const p = await donor('Old');
  const [t, l] = [await open(p.id, { amountCents: 2200 }), await withKey(LIVE_KEY, () => open(p.id, { amountCents: 2300 }))];
  const other = await otherCampaign();
  const withTest = await insertOld(wsId, { checkout_id: t.id });
  const withLive = await insertOld(wsId, { checkout_id: l.id });
  const none = await insertOld(wsId);
  // One that already says live is never rewritten from its checkout.
  const said = await insertOld(wsId, { checkout_id: t.id, mode: 'live' });
  // One that names another campaign's checkout (it never should): that
  // campaign's mode is not this one's to take.
  const strayed = await insertOld(wsId, { checkout_id: other.checkout });
  const ids = [withTest, withLive, none, said, strayed];
  const read = async () => (await db.query('select id, mode, updated_at from stripe_payments where id = any($1::uuid[])', [ids])).rows
    .map((r) => [ids.indexOf(r.id), r.mode, ms(r.updated_at)]).sort((a, b) => a[0] - b[0]);
  const before = await read();
  assert.deepEqual(before.map((r) => r[1]), [null, null, null, 'live', null], 'put in directly: no mode, and still valid');
  await db.query(FILL_MODE);
  const once = await read();
  assert.deepEqual(once.map((r) => r[1]), ['test', 'live', null, 'live', null]);
  assert.deepEqual(once.map((r) => r[2]), before.map((r) => r[2]), 'updated_at is left alone');
  // Nothing is left that a checkout of its own campaign could fill.
  const left = async () => (await one(
    'select count(*)::int as n from stripe_payments sp join stripe_checkouts co on co.id = sp.checkout_id and co.workspace_id = sp.workspace_id where sp.mode is null',
  )).n;
  assert.equal(await left(), 0);
  await db.query(FILL_MODE);
  assert.deepEqual(await read(), once, 'a second run changes nothing');
  await db.query('delete from stripe_payments where id = any($1::uuid[])', [ids]);
});

test('a restart is what fills them: the whole start-up, run again and then once more', async () => {
  const p = await donor('Restart');
  const l = await withKey(LIVE_KEY, () => open(p.id, { amountCents: 2400 }));
  const old = await insertOld(wsId, { checkout_id: l.id });
  const none = await insertOld(wsId);
  const read = async () => (await db.query('select mode, updated_at from stripe_payments where id = any($1::uuid[]) order by checkout_id nulls last', [[old, none]])).rows
    .map((r) => [r.mode, ms(r.updated_at)]);
  const before = await read();
  assert.deepEqual(before.map((r) => r[0]), [null, null]);
  await bootstrap(db);
  const once = await read();
  assert.deepEqual(once.map((r) => r[0]), ['live', null], 'filled by the start-up itself');
  assert.deepEqual(once.map((r) => r[1]), before.map((r) => r[1]), 'updated_at is left alone');
  await bootstrap(db);
  assert.deepEqual(await read(), once, 'and the next start changes nothing');
  await db.query('delete from stripe_payments where id = any($1::uuid[])', [[old, none]]);
});

test('a payment landing takes its mode from a checkout of its own campaign only', async () => {
  const p = await donor('Own');
  const t = await open(p.id, { amountCents: 2500 });
  const other = await otherCampaign();
  const row = (checkoutId) => ({
    checkout_id: checkoutId, person_id: p.id, kind: 'donation', cadence: 'once', slate: null, amount_cents: 2500,
    paid_at: '2031-01-15T20:00:00Z', paid_on: '2031-01-15', status: 'paid',
  });
  const own = await insertPayment(db, { id: wsId }, row(t.id));
  const strayed = await insertPayment(db, { id: wsId }, row(other.checkout));
  const modeOf = async (id) => (await one('select mode from stripe_payments where id = $1', [id])).mode;
  assert.equal(await modeOf(own), 'test');
  assert.equal(await modeOf(strayed), null, 'another campaign’s checkout says nothing here');
  await db.query('delete from stripe_payments where id = any($1::uuid[])', [[own, strayed]]);
});

test('the desk’s own read of test or live is as it was: a row an older build wrote still says test, from its checkout', async () => {
  const p = await donor('Desk');
  const t = await open(p.id, { amountCents: 2600 });
  const l = await withKey(LIVE_KEY, () => open(p.id, { amountCents: 2700 }));
  // No mode on either row, as a build from before the column leaves them.
  const oldTest = await insertOld(wsId, { checkout_id: t.id, person_id: p.id, paid_on: '2031-01-20' });
  const oldLive = await insertOld(wsId, { checkout_id: l.id, person_id: p.id, paid_on: '2031-01-20' });
  const recent = ok(await mgr.get('/api/payments')).recent;
  const flag = (id) => recent.find((r) => r.id === id)?.test;
  assert.deepEqual([flag(oldTest), flag(oldLive)], [true, false]);
  assert.ok(recent.every((r) => !('mode' in r) && !('refunded_at' in r) && !('dispute_lost_at' in r)), 'and the answer gains no field');
  await db.query('delete from stripe_payments where id = any($1::uuid[])', [[oldTest, oldLive]]);
});

test('the month’s total: a March refund of a February payment is March’s; test and not known are never live; another campaign’s rows are never counted', async () => {
  const otherWs = (await otherCampaign()).ws;
  const giver = await donor('Reader');
  const live = { mode: 'live' };
  // February 2031, live: three gifts, one given back in March, one in part.
  await insertOld(wsId, { ...live, amount_cents: 10000, status: 'refunded', refunded_cents: 10000, refunded_at: '2031-03-05T20:00:00Z' });
  await insertOld(wsId, { ...live, amount_cents: 5000 });
  // Given back late on March 31 in Vancouver, which is already April 1 in UTC.
  await insertOld(wsId, { ...live, amount_cents: 6000, status: 'partly_refunded', refunded_cents: 1500, refunded_at: '2031-04-01T03:00:00Z' });
  await insertOld(wsId, { ...live, kind: 'membership', amount_cents: 2500 });
  // Over the limit: refunded by base.win the same day, kept apart.
  await insertOld(wsId, { ...live, amount_cents: 40000, status: 'refunded', over_limit: true, refunded_cents: 40000, refunded_at: '2031-02-10T21:00:00Z' });
  // Test, and not known (no mode): each on its own line.
  await insertOld(wsId, { mode: 'test', amount_cents: 7000 });
  await insertOld(wsId, { amount_cents: 3000 });
  // No mode of their own yet, as an older build still running would write
  // them, and no start since: each reads its own checkout's. One that names
  // another campaign's checkout takes nothing from it.
  const [oldT, oldL] = [await open(giver.id, { amountCents: 2800 }), await withKey(LIVE_KEY, () => open(giver.id, { amountCents: 2900 }))];
  await insertOld(wsId, { kind: 'membership', paid_on: '2031-07-04', amount_cents: 2800, checkout_id: oldT.id });
  await insertOld(wsId, { kind: 'membership', paid_on: '2031-07-04', amount_cents: 2900, checkout_id: oldL.id });
  await insertOld(wsId, { kind: 'membership', paid_on: '2031-07-04', amount_cents: 3100, checkout_id: (await otherCampaign()).checkout });
  // March: tickets, part of it lost to a dispute in April; and a payment
  // partly refunded whose dispute for all of it was lost in May.
  await insertOld(wsId, { ...live, kind: 'ticket', paid_on: '2031-03-02', amount_cents: 20000, status: 'dispute_lost', dispute_cents: 8000, dispute_lost_at: '2031-04-20T20:00:00Z' });
  await insertOld(wsId, { ...live, paid_on: '2031-03-03', amount_cents: 9000, status: 'dispute_lost', refunded_cents: 4000, refunded_at: '2031-03-04T20:00:00Z', dispute_cents: 9000, dispute_lost_at: '2031-05-02T20:00:00Z' });
  // Rows from before the times were kept: money back, no time for it.
  await insertOld(wsId, { ...live, paid_on: '2031-06-01', amount_cents: 1200, status: 'refunded', refunded_cents: 1200 });
  await insertOld(wsId, { ...live, paid_on: '2031-06-02', amount_cents: 1300, status: 'dispute_lost' });
  // Another campaign's February.
  await insertOld(otherWs, { ...live, amount_cents: 99900, status: 'refunded', refunded_cents: 99900, refunded_at: '2031-03-05T20:00:00Z' });

  const ws = await one('select id, settings from workspaces where id = $1', [wsId]);
  const all = await processedByMonth(db, ws);
  assert.ok(all.every((r) => ['live', 'test', 'unknown'].includes(r.mode) && r.currency === 'cad'));
  assert.ok(all.every((r) => !('rate' in r) && !('fee_cents' in r) && !('net_cents' in r)), 'no rate and no fee');
  // The payments the tests above made are this month's; these are 2031's.
  const rows = all.filter((r) => r.month === null || r.month.startsWith('2031-'));
  const line = (month, mode, kind, over = false) => {
    const r = rows.find((x) => x.month === month && x.mode === mode && x.kind === kind && x.over_limit === over);
    return r ? [r.count, r.gross_cents, r.refunded_cents, r.dispute_lost_cents] : null;
  };
  assert.deepEqual(line('2031-02', 'live', 'donation'), [3, 21000, 0, 0], 'February: what landed; its refunds are not February’s');
  assert.deepEqual(line('2031-02', 'live', 'membership'), [1, 2500, 0, 0]);
  assert.deepEqual(line('2031-02', 'live', 'donation', true), [1, 40000, 40000, 0], 'over the limit, apart');
  assert.deepEqual(line('2031-02', 'test', 'donation'), [1, 7000, 0, 0]);
  assert.deepEqual(line('2031-02', 'unknown', 'donation'), [1, 3000, 0, 0]);
  assert.deepEqual(line('2031-03', 'live', 'donation'), [1, 9000, 10000 + 1500 + 4000, 0], 'March: its own payment, and the refunds made in March (by the campaign’s clock)');
  assert.deepEqual(line('2031-03', 'live', 'ticket'), [1, 20000, 0, 0]);
  assert.deepEqual(line('2031-04', 'live', 'ticket'), [0, 0, 0, 8000], 'April: only what the dispute took');
  assert.equal(line('2031-04', 'live', 'donation'), null, 'the refund late on March 31 is not April’s');
  // A campaign that keeps another clock: the same refund is April's there.
  const utc = (await processedByMonth(db, { id: wsId, settings: { tz: 'UTC' } })).find((r) => r.month === '2031-04' && r.mode === 'live' && r.kind === 'donation');
  assert.deepEqual([utc?.count, utc?.refunded_cents], [0, 1500]);
  assert.deepEqual(line('2031-05', 'live', 'donation'), [0, 0, 0, 5000], 'a payment never gives back more than it collected');
  assert.deepEqual(line('2031-06', 'live', 'donation'), [2, 2500, 0, 0]);
  assert.deepEqual(['test', 'live', 'unknown'].map((m) => line('2031-07', m, 'membership')), [[1, 2800, 0, 0], [1, 2900, 0, 0], [1, 3100, 0, 0]],
    'no mode of its own: its checkout’s, in its own campaign; else not known');
  assert.deepEqual(line(null, 'live', 'donation'), [0, 0, 1200, 1300], 'no time on the row: on a line of its own, not guessed');
  // Live is only what says live.
  const liveGross = rows.filter((r) => r.mode === 'live').reduce((n, r) => n + r.gross_cents, 0);
  assert.equal(liveGross, 21000 + 2500 + 40000 + 9000 + 20000 + 2500 + 2900);
  assert.ok(!rows.some((r) => r.gross_cents === 99900 || r.refunded_cents === 99900), 'nothing of the other campaign');
  // The other campaign sees its own, and only its own.
  const theirs = await processedByMonth(db, { id: otherWs, settings: {} });
  assert.deepEqual(theirs.map((r) => [r.month, r.mode, r.kind, r.count, r.gross_cents, r.refunded_cents]),
    [['2031-02', 'live', 'donation', 1, 99900, 0], ['2031-03', 'live', 'donation', 0, 0, 99900]]);
  // Nothing is written by reading.
  const n = async () => (await one('select count(*)::int as n, max(updated_at) as at from stripe_payments where workspace_id = $1', [wsId]));
  const was = await n();
  await processedByMonth(db, ws);
  assert.deepEqual(await n(), was);
});
