// A guest's seat and the messages about it (schedule/tell.js ticketPeople,
// EVENTS spec 4.7): until the CASL point is confirmed [financial agent /
// lawyer to confirm], messages about tickets go to the buyer, and to a seat's
// own person only when that person said yes to email themselves. A guest the
// buyer typed in, added to the list by the desk ("Add to our list"), gets
// nothing of their own: their buyer covers them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign } from './site-helpers.js';
import { runDueJobs } from '../lib/jobs.js';
import { newId } from '../lib/events.js';

let db, mgr, ws, g, bo, order;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const jobs = async () => { for (let i = 0; i < 8; i += 1) { const r = await runDueJobs(db, { workspaceId: ws }); if (!r.ran) break; } };

const saved = process.env.RESEND_API_KEY;
const savedUrl = process.env.BASE_PUBLIC_URL;
const realFetch = globalThis.fetch;
const emails = [];
const to = () => emails.map((e) => (Array.isArray(e.to) ? e.to[0] : e.to)).sort();

before(async () => {
  ({ db, mgr, ws } = await campaign('Gala guests'));
  ok(await mgr.get('/api/site'));
  process.env.RESEND_API_KEY = 'test-key';
  process.env.BASE_PUBLIC_URL = 'http://localhost';
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) { emails.push(JSON.parse(init.body)); return new Response('{"id":"x"}', { status: 200 }); }
    return realFetch(url, init);
  };
  ok(await mgr.action('workspace.gatherings', { on: true }));
  g = ok(await mgr.action('gathering.create', { title: 'Supper club', type: 'gala', starts_at: soon(48), ends_at: soon(51), capacity: 50 })).gathering;
  bo = await mgr.createPerson('Bo Buyer', { email: 'bo.buyer@example.org' });
  order = ok(await mgr.action('ticket.order.free', {
    gathering_id: g.id, person_id: bo.id, units: 2, attendees: [{ name: 'Fay Friend', email: 'fay.friend@example.org' }],
  }));
});
after(() => {
  globalThis.fetch = realFetch;
  if (saved === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved;
  if (savedUrl === undefined) delete process.env.BASE_PUBLIC_URL; else process.env.BASE_PUBLIC_URL = savedUrl;
});

test('a guest the desk added to the list, with no yes of their own, gets nothing; the buyer does', async () => {
  const seat = await one('select id from tickets where order_id = $1 and person_id is null', [order.order_id]);
  const took = ok(await mgr.action('ticket.person.take', { ticket_id: seat.id }));
  assert.ok(took.person_id);
  emails.length = 0;
  ok(await mgr.action('ticket.tellAll', { gathering_id: g.id, note: 'Doors open at six.' }));
  await jobs();
  assert.deepEqual(to(), ['bo.buyer@example.org']);
});

test('once the guest says yes to email themselves, they hear too', async () => {
  const fay = await one(`select id from persons where workspace_id = $1 and lower(email) = 'fay.friend@example.org'`, [ws]);
  await db.query(
    `insert into consent_events (id, workspace_id, person_id, channel, granted, source, address) values ($1, $2, $3, 'email', true, 'website-newsletter', 'fay.friend@example.org')`,
    [newId(), ws, fay.id],
  );
  emails.length = 0;
  ok(await mgr.action('ticket.tellAll', { gathering_id: g.id, note: 'Parking is behind the hall.' }));
  await jobs();
  assert.deepEqual(to(), ['bo.buyer@example.org', 'fay.friend@example.org']);
});

test('the desk sends a booking its places: on "Add a guest" with the tick, and again with "Send their places"', async () => {
  const cy = await mgr.createPerson('Cy Sponsor', { email: 'cy.sponsor@example.org' });
  emails.length = 0;
  const made = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: cy.id, units: 3, send_places: true }));
  assert.equal(made.emailed, true);
  await jobs();
  const first = emails.find((e) => (Array.isArray(e.to) ? e.to[0] : e.to) === 'cy.sponsor@example.org');
  assert.ok(first, 'their places by email');
  const code = /\/t\/([A-Za-z0-9_-]{22})/.exec(`${first.text} ${first.html}`)?.[1];
  assert.ok(code);
  const row = ok(await mgr.get(`/api/gatherings/${g.id}/attendees`)).attendees.find((a) => a.order_id === made.order_id && a.is_buyer);
  assert.equal(row.buyer_has_email, true);
  // Without the tick: nothing.
  const quiet = await mgr.createPerson('Di Quiet', { email: 'di.quiet@example.org' });
  emails.length = 0;
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: quiet.id }));
  await jobs();
  assert.equal(emails.length, 0);
  // Sent again: a new link, the old one ends.
  emails.length = 0;
  ok(await mgr.action('ticket.order.send', { order_id: made.order_id }));
  await jobs();
  const again = /\/t\/([A-Za-z0-9_-]{22})/.exec(`${emails[0].text} ${emails[0].html}`)?.[1];
  assert.ok(again && again !== code);
});

test('when the places can’t be emailed the desk is told why: no email on file, or no website address yet', async () => {
  const nobody = await mgr.createPerson('Nel Noemail');
  emails.length = 0;
  const made = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: nobody.id, send_places: true }));
  assert.equal(made.emailed, false);
  assert.equal(made.not_sent, 'no_email');
  const again = await mgr.action('ticket.order.send', { order_id: made.order_id });
  assert.equal(again.status, 409);
  assert.equal(again.json.not_sent, 'no_email');
  // No address for the links: not sent, and said so.
  const em = await mgr.createPerson('Ed Emailed', { email: 'ed.emailed@example.org' });
  delete process.env.BASE_PUBLIC_URL;
  try {
    const r = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: em.id, send_places: true }));
    assert.equal(r.emailed, false);
    assert.equal(r.not_sent, 'no_site_address');
    const s = await mgr.action('ticket.order.send', { order_id: r.order_id });
    assert.equal(s.status, 409);
    assert.equal(s.json.not_sent, 'no_site_address');
  } finally { process.env.BASE_PUBLIC_URL = 'http://localhost'; }
  // Sent: nothing to say.
  const fine = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: em.id, send_places: true }));
  assert.equal(fine.emailed, true);
  assert.equal(fine.not_sent, undefined);
  await jobs();
  assert.deepEqual(to(), ['ed.emailed@example.org']);
});

test('the evening-before reminder says how to get in, and the table when seated', async () => {
  const { ticketWords } = await import('../ext/schedule/tell.js');
  const w = ticketWords({ say: 'reminder', shift: { title: 'Supper club', starts_at: new Date(Date.now() + 86400000) }, count: 8, table: 'Table 3', workspaceName: 'Gala guests' });
  assert.match(w.email, /Bring the email with your places, or your codes\. At the door we can also find you by name\./);
  assert.match(w.email, /Your table: Table 3\./);
  const c = ticketWords({ say: 'cancelled', shift: { title: 'Supper club', starts_at: new Date() }, table: 'Table 3', workspaceName: 'Gala guests' });
  assert.ok(!/Bring the email|Your table/.test(c.email), 'not on a cancellation');
  // Through the reminder run: a seated order's buyer hears their table.
  const seated = ok(await mgr.action('gathering.create', { title: 'Seated supper', type: 'gala', starts_at: soon(30), ends_at: soon(33), capacity: 20, seating: true })).gathering;
  ok(await mgr.action('gathering.tables.add', { gathering_id: seated.id, count: 1, seats: 4 }));
  const eve = await mgr.createPerson('Eve Seated', { email: 'eve.seated@example.org' });
  const o = ok(await mgr.action('ticket.order.free', { gathering_id: seated.id, person_id: eve.id, units: 2 }));
  const plan = ok(await mgr.get(`/api/gatherings/${seated.id}/seating`));
  ok(await mgr.action('ticket.seat', { gathering_id: seated.id, table_id: plan.tables[0].id, order_id: o.order_id }));
  emails.length = 0;
  ok(await mgr.action('ticket.tellAll', { gathering_id: seated.id, note: 'Doors at six.' }));
  await jobs();
  const mail = emails.find((e) => (Array.isArray(e.to) ? e.to[0] : e.to) === 'eve.seated@example.org');
  assert.match(mail.text, /Your table: Table 1\./);
});
