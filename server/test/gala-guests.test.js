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
const realFetch = globalThis.fetch;
const emails = [];
const to = () => emails.map((e) => (Array.isArray(e.to) ? e.to[0] : e.to)).sort();

before(async () => {
  ({ db, mgr, ws } = await campaign('Gala guests'));
  process.env.RESEND_API_KEY = 'test-key';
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
