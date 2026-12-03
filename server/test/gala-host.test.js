// A house party's host (ext/gatherings/hosts.js, EVENTS spec 4.19): a
// house party only; the host's own link opens their party's list and no
// other — names and places, never an email, a phone or money; they add a
// guest, take one off, check one in; a new link ends the old; a new host
// ends it too; off, or deleted, the link is gone.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, hit, send, ok as okSite } from './site-helpers.js';
import { randomUUID } from 'node:crypto';

let db, mgr, ws, party, other, host, hostPath;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const saved = process.env.BASE_PUBLIC_URL;

before(async () => {
  ({ db, mgr, ws } = await campaign('Gala hosts'));
  ok(await mgr.get('/api/site'));
  process.env.BASE_PUBLIC_URL = 'http://localhost';
  ok(await mgr.action('workspace.gatherings', { on: true }));
  party = ok(await mgr.action('gathering.create', { title: 'Backyard evening', type: 'house_party', starts_at: soon(30), ends_at: soon(33), capacity: 12, slug: 'backyard-evening' })).gathering;
  other = ok(await mgr.action('gathering.create', { title: 'Big rally', type: 'rally', starts_at: soon(40), ends_at: soon(42), capacity: 100 })).gathering;
  ok(await mgr.action('gathering.publish', { id: party.id, on: true }));
  host = await mgr.createPerson('Hana Host', { email: 'hana.host@example.org' });
});

test('a house party only; the link opens that party’s list and nothing else', async () => {
  assert.equal((await mgr.action('gathering.host.set', { gathering_id: other.id, person_id: host.id })).status, 409);
  assert.equal((await mgr.action('gathering.host.send', { gathering_id: party.id })).status, 409, 'no host yet');
  ok(await mgr.action('gathering.host.set', { gathering_id: party.id, person_id: host.id }));
  const sent = ok(await mgr.action('gathering.host.send', { gathering_id: party.id }));
  assert.equal(sent.emailed, true);
  hostPath = new URL(sent.url).pathname;
  assert.match(hostPath, /^\/site\/h\/[A-Za-z0-9_-]{22}$/);
  okSite(await send('tickets', { gathering_id: party.id, [`qty_${ok(await mgr.get(`/api/gatherings/${party.id}`)).types.find((y) => !y.walk_in).id}`]: 2, first_name: 'Gus', last_name: 'Guest', email: 'gus.guest@example.org', phone: '604-555-0177' }));
  ok(await mgr.action('ticket.order.free', { gathering_id: other.id, name: 'Rae Rally' }));
  const page = await hit(hostPath);
  assert.equal(page.status, 200);
  assert.match(page.text, /Your guest list/);
  assert.match(page.text, /Gus Guest/);
  assert.ok(!page.text.includes('gus.guest@example.org') && !page.text.includes('555-0177'), 'no contact details');
  assert.ok(!page.text.includes('Rae Rally'), 'another event’s list is not there');
  assert.match(page.headers.get('x-robots-tag') || '', /noindex/);
  const log = await rows(`select payload from events where entity_type = 'gathering_host'`);
  assert.ok(!JSON.stringify(log).includes(hostPath.slice(-22)), 'the link is never in the log');
});

test('the host adds a guest, checks one in, takes one off', async () => {
  const add = await hit(hostPath, { method: 'POST', form: { do: 'add', name: 'Ola Friend', places: '2' } });
  assert.equal(add.status, 303);
  assert.match(add.location, /done=added/);
  const list = ok(await mgr.get(`/api/gatherings/${party.id}/attendees`));
  const olaOrder = list.attendees.find((a) => a.name === 'Ola Friend').order_id;
  const ola = list.attendees.filter((a) => a.order_id === olaOrder);
  assert.equal(ola.length, 2);
  const gus = list.attendees.find((a) => a.name === 'Gus Guest');
  const inn = await hit(hostPath, { method: 'POST', form: { do: 'in', ticket: gus.id } });
  assert.match(inn.location, /done=in/);
  assert.equal((await rows('select status from tickets where id = $1', [gus.id]))[0].status, 'checked_in');
  const off = await hit(hostPath, { method: 'POST', form: { do: 'cancel', order: ola[0].order_id } });
  assert.match(off.location, /done=cancelled/);
  assert.ok((await rows('select status from tickets where order_id = $1', [ola[0].order_id])).every((t) => t.status === 'cancelled'));
  // Another event's booking: untouched.
  const rae = (await rows(`select o.id from ticket_orders o where o.gathering_id = $1`, [other.id]))[0];
  const r = await hit(hostPath, { method: 'POST', form: { do: 'cancel', order: rae.id } });
  assert.equal(r.status, 303);
  assert.ok(!/done=/.test(r.location));
  assert.ok((await rows('select status from tickets where order_id = $1', [rae.id])).every((t) => t.status === 'issued'));
  const by = await rows(`select payload from events where entity_type = 'ticket_order' and entity_id = $1 and op = 'update'`, [ola[0].order_id]);
  assert.ok(by.some((e) => (typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload).by === 'host'));
});

test('a new link ends the old; a new host does too; off, the link is gone', async () => {
  const again = ok(await mgr.action('gathering.host.send', { gathering_id: party.id }));
  assert.equal((await hit(hostPath)).status, 404);
  hostPath = new URL(again.url).pathname;
  assert.equal((await hit(hostPath)).status, 200);
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await hit(hostPath)).status, 404);
  ok(await mgr.action('workspace.gatherings', { on: true }));
  const next = await mgr.createPerson('Ike Cohost', { email: 'ike.cohost@example.org' });
  ok(await mgr.action('gathering.host.set', { gathering_id: party.id, person_id: next.id }));
  assert.equal((await hit(hostPath)).status, 404);
});

test('a host whose address bounced is not emailed: the desk is shown the link', async () => {
  const next = await mgr.createPerson('Bea Bounced', { email: 'bea.bounced@example.org' });
  await db.query(`insert into email_suppressions (id, workspace_id, email, reason, source) values ($1, $2, 'bea.bounced@example.org', 'bounce', 'test')`, [randomUUID(), ws]);
  ok(await mgr.action('gathering.host.set', { gathering_id: party.id, person_id: next.id }));
  const sent = ok(await mgr.action('gathering.host.send', { gathering_id: party.id }));
  assert.equal(sent.emailed, false);
  assert.ok(sent.url);
  hostPath = new URL(sent.url).pathname;
  assert.equal((await hit(hostPath)).status, 200);
});

test('a host tagged do-not-contact or do-not-email, or whose address is blocked, is not emailed: the desk is shown the link', async () => {
  const { blockSalt, writeBlock } = await import('../lib/blocks.js');
  const dnc = await mgr.createPerson('Dee Nocontact', { email: 'dee.nocontact@example.org', tags: ['do-not-contact'] });
  const dne = await mgr.createPerson('Ed Noemail', { email: 'ed.noemail@example.org', tags: ['Do-Not-Email'] });
  const blk = await mgr.createPerson('Bo Blocked', { email: 'bo.blocked@example.org' });
  await writeBlock(db, ws, await blockSalt(db, ws, { make: true }), { channel: 'email', value: 'bo.blocked@example.org', reason: 'erased' });
  for (const p of [dnc, dne, blk]) {
    const tags = (await rows('select tags from persons where id = $1', [p.id]))[0].tags;
    ok(await mgr.action('gathering.host.set', { gathering_id: party.id, person_id: p.id }));
    const sent = ok(await mgr.action('gathering.host.send', { gathering_id: party.id }));
    assert.equal(sent.emailed, false, `${p.id} ${JSON.stringify(tags)}`);
    assert.ok(sent.url);
    hostPath = new URL(sent.url).pathname;
    assert.equal((await hit(hostPath)).status, 200);
  }
});

test('no longer a house party: the old link opens nothing, and the host is gone', async () => {
  ok(await mgr.action('gathering.edit', { id: party.id, type: 'town_hall' }));
  assert.equal((await hit(hostPath)).status, 404);
  assert.equal(ok(await mgr.get(`/api/gatherings/${party.id}`)).host, null);
  assert.equal((await rows('select id from gathering_hosts where gathering_id = $1', [party.id])).length, 0);
  // Ending a host works whatever the event is.
  ok(await mgr.action('gathering.host.set', { gathering_id: party.id, person_id: null }));
  if (saved === undefined) delete process.env.BASE_PUBLIC_URL; else process.env.BASE_PUBLIC_URL = saved;
});
