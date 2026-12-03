// The waiting list (ext/gatherings/waitlist.js, EVENTS spec 4.19): joined
// only once an event is full and only with the list on; a place freed is
// offered to the first person waiting, held for them until a time, with a
// link to claim it; claimed, the places are theirs; let run out or given up,
// they go to the next person. And the buyer's own calendar link (/t/<calendar
// code>.ics), which follows a cancellation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, hit, send, ok as okSite } from './site-helpers.js';
import { runDueJobs } from '../lib/jobs.js';
import { calCode } from '../ext/gatherings/codes.js';

let db, mgr, ws, g, type;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const jobs = async () => { for (let i = 0; i < 4; i += 1) await runDueJobs(db, { workspaceId: ws }); };

const realFetch = globalThis.fetch;
const saved = { key: process.env.RESEND_API_KEY, url: process.env.BASE_PUBLIC_URL };
const emails = [];

before(async () => {
  ({ db, mgr, ws } = await campaign('Gala waitlist'));
  ok(await mgr.get('/api/site'));
  process.env.RESEND_API_KEY = 'test-key';
  process.env.BASE_PUBLIC_URL = 'http://localhost';
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      emails.push(JSON.parse(init.body));
      return new Response('{"id":"x"}', { status: 200 });
    }
    return realFetch(url, init);
  };
  ok(await mgr.action('workspace.gatherings', { on: true }));
  g = ok(await mgr.action('gathering.create', {
    title: 'Small supper', starts_at: soon(72), ends_at: soon(75), type: 'gala', slug: 'small-supper', capacity: 2, waitlist: true, offer_hours: 12,
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  type = ok(await mgr.get(`/api/gatherings/${g.id}`)).types.find((y) => !y.walk_in);
});
after(() => {
  globalThis.fetch = realFetch;
  for (const [k, env] of [['key', 'RESEND_API_KEY'], ['url', 'BASE_PUBLIC_URL']]) {
    if (saved[k] === undefined) delete process.env[env]; else process.env[env] = saved[k];
  }
});

const book = (name, email, n = 1, extra = {}) => send('tickets', { gathering_id: g.id, [`qty_${type.id}`]: n, first_name: name, email, ...extra });
const wait = (name, email, n = 1) => book(name, email, n, { waitlist: '1' });
const linkIn = (re) => {
  for (let i = emails.length - 1; i >= 0; i -= 1) {
    const m = re.exec(`${emails[i].text || ''} ${emails[i].html || ''}`);
    if (m) return m[1];
  }
  return null;
};

let first;
test('the list opens only when the event is full', async () => {
  const early = await wait('Ann', 'ann.wait@example.org');
  assert.equal(early.status, 400, JSON.stringify(early.json));
  okSite(await book('Bea', 'bea.book@example.org', 2));
  const page = await hit('/site/events/small-supper');
  assert.match(page.text, /Join the waiting list/);
  okSite(await wait('Ann', 'ann.wait@example.org'));
  // A plain form post (no script): back to the page, which says so.
  const plain = await hit('/site/api/forms/tickets', { method: 'POST', form: { gathering_id: g.id, [`qty_${type.id}`]: 1, first_name: 'Cal', email: 'cal.wait@example.org', waitlist: '1' } });
  assert.equal(plain.status, 303);
  assert.match(plain.location, /\/events\/small-supper\?sent=waitlist/);
  assert.match((await hit(new URL(plain.location, 'http://localhost').pathname + '?sent=waitlist')).text, /You’re on the waiting list/);
  const list = ok(await mgr.get(`/api/gatherings/${g.id}/waitlist`));
  assert.equal(list.rows.length, 2);
  assert.ok(list.rows.every((w) => w.status === 'waiting'));
  first = list.rows[0];
  // A second join by the same person is the same entry.
  okSite(await wait('Ann', 'ann.wait@example.org'));
  assert.equal(ok(await mgr.get(`/api/gatherings/${g.id}/waitlist`)).rows.length, 2);
});

let claimPath;
test('a place freed is offered to the first in line, with a link to claim it', async () => {
  const bea = await one(`select o.id from ticket_orders o where o.gathering_id = $1 and o.status = 'free'`, [g.id]);
  const seat = await one(`select id from tickets where order_id = $1 order by created_at limit 1`, [bea.id]);
  ok(await mgr.action('ticket.cancel', { ticket_id: seat.id }));
  await jobs();
  const w = await one('select status, offered_until, order_id from ticket_waitlist where id = $1', [first.id]);
  assert.equal(w.status, 'offered');
  const hours = (new Date(w.offered_until).getTime() - Date.now()) / 3600000;
  assert.ok(hours > 11.5 && hours <= 12, `held about 12 hours (${hours})`);
  const held = await rows(`select status from tickets where order_id = $1`, [w.order_id]);
  assert.deepEqual(held.map((t) => t.status), ['held']);
  claimPath = linkIn(/http:\/\/localhost(\/site\/events\/small-supper\/claim\/[A-Za-z0-9_-]{22})/);
  assert.ok(claimPath, 'the offer email carries the claim link');
  // Still full for everyone else.
  assert.equal((await book('Dan', 'dan.book@example.org')).status, 400);
  const page = await hit(claimPath);
  assert.equal(page.status, 200);
  assert.match(page.text, /A place is free for you/);
  assert.match(page.headers.get('x-robots-tag') || '', /noindex/);
});

test('claimed: the place is theirs; a wrong or used link is gone', async () => {
  const r = await hit(claimPath, { method: 'POST', form: { do: 'claim' } });
  assert.equal(r.status, 303);
  assert.match(r.location, /sent=tickets/);
  const w = await one('select status, order_id, code_hash from ticket_waitlist where id = $1', [first.id]);
  assert.equal(w.status, 'claimed');
  assert.equal(w.code_hash, null);
  const seats = await rows('select status from tickets where order_id = $1', [w.order_id]);
  assert.deepEqual(seats.map((t) => t.status), ['issued']);
  assert.equal((await hit(claimPath)).status, 404);
  assert.equal((await hit('/site/events/small-supper/claim/AAAAAAAAAAAAAAAAAAAAAA')).status, 404);
});

test('an offer let run out, or given up, goes to the next person', async () => {
  // Dee joins behind Cal; a place frees: Cal is offered it.
  okSite(await wait('Dee', 'dee.wait@example.org'));
  const bea = await one(`select o.id from ticket_orders o where o.gathering_id = $1 and o.status = 'free' order by o.created_at limit 1`, [g.id]);
  const seat = await one(`select id from tickets where order_id = $1 and status = 'issued' limit 1`, [bea.id]);
  ok(await mgr.action('ticket.cancel', { ticket_id: seat.id }));
  await jobs();
  const cal = await one(`select w.id, w.order_id from ticket_waitlist w join persons p on p.id = w.person_id where p.email = 'cal.wait@example.org'`);
  assert.equal((await one('select status from ticket_waitlist where id = $1', [cal.id])).status, 'offered');
  // Cal lets it run out.
  await db.query(`update ticket_waitlist set offered_until = now() - interval '1 minute' where id = $1`, [cal.id]);
  await db.query(`update tickets set held_until = now() - interval '1 minute' where order_id = $1`, [cal.order_id]);
  await db.query(`update ticket_orders set held_until = now() - interval '1 minute' where id = $1`, [cal.order_id]);
  await db.query(`update jobs set run_at = now() where workspace_id = $1 and status = 'pending'`, [ws]).catch(() => {});
  await jobs();
  assert.equal((await one('select status from ticket_waitlist where id = $1', [cal.id])).status, 'expired');
  const dee = await one(`select w.id from ticket_waitlist w join persons p on p.id = w.person_id where p.email = 'dee.wait@example.org'`);
  assert.equal((await one('select status from ticket_waitlist where id = $1', [dee.id])).status, 'offered');
  // Dee gives it up: nobody left to offer it to, and the place is free again.
  const path = linkIn(/http:\/\/localhost(\/site\/events\/small-supper\/claim\/[A-Za-z0-9_-]{22})/);
  const r = await hit(path, { method: 'POST', form: { do: 'giveup' } });
  assert.equal(r.status, 303);
  assert.match(r.location, /sent=gaveup/);
  assert.equal((await one('select status from ticket_waitlist where id = $1', [dee.id])).status, 'left');
  okSite(await book('Eve', 'eve.book@example.org'));
});

test('the buyer’s own calendar link follows the event, and a cancellation', async () => {
  const eve = await one(`select o.id from ticket_orders o join persons p on p.id = o.person_id where p.email = 'eve.book@example.org'`);
  await jobs();
  const code = linkIn(/http:\/\/localhost\/site\/t\/([A-Za-z0-9_-]{22})/);
  assert.ok(code);
  const order = await hit(`/site/t/${code}`);
  const cal = `/site/t/${calCode(code)}.ics`;
  assert.ok(order.text.includes(cal), 'the order page links its own calendar file');
  const ics = await hit(cal);
  assert.equal(ics.status, 200);
  assert.match(ics.text, /SUMMARY:Small supper/);
  assert.match(ics.text, /STATUS:CONFIRMED/);
  assert.ok(!ics.text.includes(code), 'the order’s own code is not in the calendar');
  ok(await mgr.action('ticket.order.cancel', { order_id: eve.id }));
  assert.match((await hit(cal)).text, /STATUS:CANCELLED/);
  assert.equal((await hit('/site/t/AAAAAAAAAAAAAAAAAAAAAA.ics')).status, 404);
});

test('off: the list and its links answer not found', async () => {
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.get(`/api/gatherings/${g.id}/waitlist`)).status, 404);
  assert.equal((await hit('/site/events/small-supper/claim/AAAAAAAAAAAAAAAAAAAAAA')).status, 404);
  ok(await mgr.action('workspace.gatherings', { on: true }));
});
