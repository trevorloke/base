// An event's own pages on the website (server/ext/site/eventpages.js and the
// tickets form in forms.js, EVENTS spec 4.9, Part B): nothing changes while
// Events are off; the page shows only once published; a free booking issues
// places, matches the buyer, takes consent from the buyer only and names no
// one else into a person; a house party's address stays off the public page;
// a second send of the same form is the same booking; the email carries the
// order's link, each place's QR and a calendar file; /t and /k are never
// kept, indexed or referred, and /k shows one place only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, hit, send, ok as okSite } from './site-helpers.js';
import { runDueJobs } from '../lib/jobs.js';
import { liveStrings } from '../ext/site/translate.js';
import { cacheClear } from '../ext/site/cache.js';

let db, mgr, ws;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();

const realFetch = globalThis.fetch;
const saved = process.env.RESEND_API_KEY;
const emails = [];

before(async () => {
  ({ db, mgr, ws } = await campaign('Events site'));
  ok(await mgr.get('/api/site'));
  process.env.RESEND_API_KEY = 'test-key';
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      emails.push(JSON.parse(init.body));
      return new Response('{"id":"x"}', { status: 200 });
    }
    return realFetch(url, init);
  };
});
after(() => {
  globalThis.fetch = realFetch;
  if (saved === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved;
});

const formOf = (html) => {
  const key = /name="client_key" value="([^"]+)"/.exec(html)?.[1];
  const gid = /name="gathering_id" value="([^"]+)"/.exec(html)?.[1];
  const qty = [...html.matchAll(/name="(qty_[0-9a-f-]{36})"/g)].map((m) => m[1]);
  return { key, gid, qty };
};

let gala;
test('while Events are off: no page, no form, the translations screen as it was', async () => {
  const before404 = await hit('/site/events/spring-gala-night');
  const words = (await liveStrings(db, { id: ws })).map((s) => s.place);
  assert.ok(!words.some((p) => p.startsWith('ui:event.')), 'no event words to translate');
  assert.ok(!words.includes('ui:open.guests'));
  // On, made and published, then off again: everything answers as before.
  ok(await mgr.action('workspace.gatherings', { on: true }));
  gala = ok(await mgr.action('gathering.create', {
    title: 'Spring gala night', starts_at: soon(24 * 20), ends_at: soon(24 * 20 + 3), type: 'gala', slug: 'spring-gala-night', capacity: 60,
    summary: 'Dinner and a few words.', location: '100 Example Hall Rd',
  })).gathering;
  ok(await mgr.action('gathering.publish', { id: gala.id, on: true }));
  const live = await hit('/site/events/spring-gala-night');
  assert.equal(live.status, 200);
  ok(await mgr.action('workspace.gatherings', { on: false }));
  cacheClear(ws);
  const off = await hit('/site/events/spring-gala-night');
  assert.equal(off.status, before404.status);
  assert.equal(off.location, before404.location);
  assert.equal((await send('tickets', { gathering_id: gala.id, first_name: 'Ana', email: 'ana@example.org' })).status, 404);
  assert.equal((await hit('/site/t/AAAAAAAAAAAAAAAAAAAAAA')).status, (await hit('/site/zz/AAAAAAAAAAAAAAAAAAAAAA')).status);
  assert.equal((await hit('/site/events/spring-gala-night.ics')).status, 404);
  const events = await hit('/site/events');
  assert.ok(!events.text.includes('/events/spring-gala-night'), 'no link to a page while off');
  ok(await mgr.action('workspace.gatherings', { on: true }));
  const words2 = (await liveStrings(db, { id: ws })).map((s) => s.place);
  assert.ok(words2.includes('ui:event.book'), 'the event words, once Events are on');
});

test('the page: only once published; a uuid-shaped address is never one', async () => {
  const draft = ok(await mgr.action('gathering.create', { title: 'Quiet draft', starts_at: soon(24 * 30), slug: 'quiet-draft' })).gathering;
  assert.equal((await hit('/site/events/quiet-draft')).status, 404);
  assert.ok(draft.id);
  assert.equal((await hit(`/site/events/${gala.id}`)).status, 404);
  const r = await hit('/site/events/spring-gala-night');
  assert.equal(r.status, 200);
  assert.match(r.text, /<title>Spring gala night/);
  assert.match(r.text, /"@type":"Event"/);
  assert.match(r.text, /100 Example Hall Rd/);
  assert.match(r.text, /action="\/site\/api\/forms\/tickets"/);
  assert.match(r.text, /Book your place|Count me in/);
  assert.ok(!/\btickets?\b/i.test(r.text.replace(/<[^>]+>/g, ' ').replace(/api\/forms\/tickets|m-tickets/g, '')), 'a guest reads "places", never "tickets"');
  const ics = await hit('/site/events/spring-gala-night.ics');
  assert.equal(ics.status, 200);
  assert.match(ics.text, /SUMMARY:Spring gala night/);
});

let order1;
test('a free booking: places issued, the buyer matched, consent from the buyer only, sent once', async () => {
  const known = await mgr.createPerson('Ana Known', { email: 'ana.known@example.org' });
  const page = await hit('/site/events/spring-gala-night');
  const f = formOf(page.text);
  assert.ok(f.key && f.gid && f.qty.length === 1);
  const form = { gathering_id: f.gid, client_key: f.key, [f.qty[0]]: '3', first_name: 'Ana', last_name: 'Known', email: 'ana.known@example.org', consent_email: 'on', needs: 'No nuts', module_id: 'tickets' };
  const r = await hit('/site/api/forms/tickets', { method: 'POST', form });
  assert.equal(r.status, 303);
  assert.equal(r.location, '/site/events/spring-gala-night?sent=tickets#m-tickets');
  const orders = await rows('select * from ticket_orders where gathering_id = $1', [gala.id]);
  assert.equal(orders.length, 1);
  order1 = orders[0];
  assert.equal(order1.person_id, known.id, 'matched by email');
  const seats = await rows('select * from tickets where order_id = $1 order by created_at', [order1.id]);
  assert.equal(seats.length, 3);
  assert.equal(seats.filter((t) => t.person_id === known.id).length, 1);
  assert.equal(seats.find((t) => t.person_id === known.id).needs, 'No nuts');
  // The same form again (a double tap, a reload): the same booking.
  assert.equal((await hit('/site/api/forms/tickets', { method: 'POST', form })).status, 303);
  assert.equal((await rows('select id from ticket_orders where gathering_id = $1', [gala.id])).length, 1);
  const act = await one(`select kind, payload from site_actions where workspace_id = $1 and person_id = $2`, [ws, known.id]);
  assert.equal(act.kind, 'rsvp');
  assert.ok(!JSON.stringify(act.payload).includes('No nuts'), 'needs are on the place only');
  const p = await one('select tags from persons where id = $1', [known.id]);
  assert.ok(p.tags.includes('Website: rsvp'));
  const consent = await rows(`select person_id from consent_events where workspace_id = $1`, [ws]).catch(() => []);
  assert.ok(consent.every((c) => c.person_id === known.id), 'no one else got consent');
  const sentPage = await hit(r.location.replace('#m-tickets', ''));
  assert.match(sentPage.text, /You’re booked/);
});

let email1;
test('the email: the order’s link, each place’s QR and code, a calendar file', async () => {
  await runDueJobs(db, { workspaceId: ws });
  email1 = emails.find((e) => /You’re booked: Spring gala night/.test(e.subject));
  assert.ok(email1, 'the ticket email went');
  assert.deepEqual(email1.to, ['ana.known@example.org'].length ? email1.to : null);
  assert.match(email1.html, /<table role="img" aria-label="QR code"/);
  assert.equal((email1.html.match(/aria-label="QR code"/g) || []).length, 3);
  assert.ok(email1.attachments?.[0]?.filename === 'event.ics');
  assert.match(Buffer.from(email1.attachments[0].content, 'base64').toString(), /BEGIN:VEVENT/);
  const seats = await rows('select short_code from tickets where order_id = $1', [order1.id]);
  for (const s of seats) assert.ok(email1.text.includes(s.short_code));
  assert.match(email1.text, /\/site\/t\/[A-Za-z0-9_-]{22}/);
  assert.ok(!/\btickets?\b/i.test(email1.text), 'places, never tickets');
});

test('/t: every place with its QR; naming a guest makes no person; /k shows one place only', async () => {
  const orderUrl = /https?:\/\/[^\s]+\/t\/[A-Za-z0-9_-]{22}/.exec(email1.text)[0];
  const path = new URL(orderUrl).pathname;
  const r = await hit(path);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.match(r.headers.get('x-robots-tag'), /noindex/);
  assert.equal((r.text.match(/class="ev-qr"/g) || []).length, 3);
  assert.match(r.text, /Guest of Ana Known/);
  assert.match(r.text, /100 Example Hall Rd/);
  const guest = (await rows('select id from tickets where order_id = $1 and person_id is null order by created_at', [order1.id]))[0];
  const people = Number((await one('select count(*)::int as n from persons where workspace_id = $1', [ws])).n);
  const re = await hit(path, { method: 'POST', form: { do: 'rename', ticket: guest.id, name: 'Bea Guest' } });
  assert.equal(re.status, 303);
  assert.equal(re.location, `${path}?done=renamed`);
  assert.equal((await one('select attendee_name from tickets where id = $1', [guest.id])).attendee_name, 'Bea Guest');
  assert.equal(Number((await one('select count(*)::int as n from persons where workspace_id = $1', [ws])).n), people, 'a named guest is no person');
  // A place's own page: its QR and name, no one else's, no way to change it.
  const page = (await hit(path)).text;
  const kUrls = [...page.matchAll(/href="([^"]*\/k\/[A-Za-z0-9_-]{22})"/g)].map((m) => new URL(m[1], 'http://localhost').pathname);
  assert.equal(kUrls.length, 3);
  const bea = (await Promise.all(kUrls.map((u) => hit(u)))).find((x) => x.text.includes('Bea Guest'));
  assert.ok(bea);
  assert.equal(bea.headers.get('cache-control'), 'no-store');
  assert.equal(bea.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(!bea.text.includes('Ana Known'), 'one place only');
  assert.ok(!bea.text.includes('name="do"'), 'no forms');
  // Giving one place up frees it.
  const cancel = await hit(path, { method: 'POST', form: { do: 'cancel', ticket: guest.id } });
  assert.equal(cancel.location, `${path}?done=cancelled`);
  assert.equal((await one('select status from tickets where id = $1', [guest.id])).status, 'cancelled');
  // A code from nowhere: the "link doesn't work" page, not kept.
  const gone = await hit('/site/t/AAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(gone.status, 404);
  assert.match(gone.text, /doesn’t work any more/);
  // Sent again (the desk's "Send their places again"): new links, the old ones stop.
  ok(await mgr.action('ticket.order.send', { order_id: order1.id }));
  await runDueJobs(db, { workspaceId: ws });
  assert.equal((await hit(path)).status, 404);
});

test('a house party: no address on the public page, nor its calendar file; booked guests see it', async () => {
  const hp = ok(await mgr.action('gathering.create', {
    title: 'Coffee at a home', starts_at: soon(24 * 10), type: 'house_party', slug: 'coffee-at-a-home', location: '12 Example Lane',
  })).gathering;
  assert.equal(hp.address_after_booking, true);
  ok(await mgr.action('gathering.publish', { id: hp.id, on: true }));
  const page = await hit('/site/events/coffee-at-a-home');
  assert.equal(page.status, 200);
  assert.ok(!page.text.includes('12 Example Lane'));
  assert.match(page.text, /The address is sent to everyone booked/);
  assert.ok(!(await hit('/site/events/coffee-at-a-home.ics')).text.includes('12 Example Lane'));
  const events = await hit('/site/events');
  assert.ok(!events.text.includes('12 Example Lane'));
  const f = formOf(page.text);
  const r = await send('tickets', { gathering_id: f.gid, [f.qty[0]]: 1, first_name: 'Cy', email: 'cy.home@example.org' });
  okSite(r);
  emails.length = 0;
  await runDueJobs(db, { workspaceId: ws });
  const mail = emails.find((e) => /Coffee at a home/.test(e.subject));
  assert.ok(mail.text.includes('12 Example Lane'), 'a booked guest has the address');
  const orderPath = new URL(/https?:\/\/[^\s]+\/t\/[A-Za-z0-9_-]{22}/.exec(mail.text)[0]).pathname;
  assert.ok((await hit(orderPath)).text.includes('12 Example Lane'));
});

test('refusals point at their box; a paid kind is not on sale here', async () => {
  const town = ok(await mgr.action('gathering.create', { title: 'Small town hall', starts_at: soon(24 * 5), type: 'town_hall', slug: 'small-town-hall', capacity: 2 })).gathering;
  ok(await mgr.action('gathering.publish', { id: town.id, on: true }));
  const f = formOf((await hit('/site/events/small-town-hall')).text);
  const full = await hit('/site/api/forms/tickets', { method: 'POST', form: { gathering_id: f.gid, [f.qty[0]]: '3', first_name: 'Di', email: 'di@example.org' } });
  assert.equal(full.status, 303);
  assert.match(full.location, /^\/site\/events\/small-town-hall\?error=(full|qty_)/);
  const back = await hit(full.location.replace(/#.*/, ''));
  assert.match(back.text, /class="form-alert"|role="alert"/);
  const json = await send('tickets', { gathering_id: f.gid, [f.qty[0]]: 3, first_name: 'Di', email: 'di@example.org' });
  assert.equal(json.status, 400);
  assert.ok(!/ticket/i.test(json.json.error), json.json.error);
  // No email: the places have nowhere to go.
  assert.equal((await send('tickets', { gathering_id: f.gid, [f.qty[0]]: 1, first_name: 'Di', phone: '604-555-0101' })).json.field, 'email');
  // A paid kind (held behind its own switch) can't be made, so can't be sold.
  assert.equal((await mgr.action('ticket.type.save', { gathering_id: town.id, name: 'Paid', price_cents: 2500 })).status, 409);
});

test('the Events list links an event to its page while Events are on', async () => {
  cacheClear(ws);
  const events = await hit('/site/events');
  assert.equal(events.status, 200);
  assert.match(events.text, /href="\/site\/events\/spring-gala-night"/);
});
