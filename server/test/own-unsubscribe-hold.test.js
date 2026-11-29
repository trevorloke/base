// base.win's own unsubscribe links at the foot of a list email (/bu) and a
// ladder email (/lu), for an address that was never on the newsletter list:
// besides do-not-email on everyone with it (as before), the address gets a
// list row that says "unsubscribed" — the same hold a website unsubscribe
// leaves (ext/intake/consent.js) — so whoever is imported or added with it
// later gets no list email, and only the person can rejoin. The page they
// see says the same whether or not they were on file. One campaign's hold
// never touches another campaign in the same database. A press release's
// own link (about releases only) still leaves the newsletter alone.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { app } from '../index.js';
import { whyNot } from '../lib/reach.js';
import { holdOffList } from '../lib/listhold.js';

const tag = Math.random().toString(36).slice(2, 8);
const mail = (who) => `${who}.hold.${tag}@example.org`;
let db;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };

const campaign = async (name) => {
  const c = new Client();
  const r = await c.signup({ workspaceName: `${name} ${tag}`, email: mail(`mgr-${name.toLowerCase()}`), jurisdiction: 'bc-municipal' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { c, ws: r.json.workspace.id };
};
// A link clicked: the form's button, or a mail app's one-click unsubscribe.
const click = async (path) => {
  const res = await app.request(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  return { status: res.status, text: await res.text() };
};
const subOf = async (ws, email) => (await db.query(
  'select id, status, source, unsubscribed_at from subscriptions where workspace_id = $1 and email = $2', [ws, email],
)).rows[0];
const tagsOf = async (id) => { const t = (await db.query('select tags from persons where id = $1', [id])).rows[0].tags; return typeof t === 'string' ? JSON.parse(t) : t; };
const nos = async (ws, address) => (await db.query(
  "select person_id, source from consent_events where workspace_id = $1 and channel = 'email' and address = $2 and granted = false order by created_at, id", [ws, address],
)).rows;
const eventCount = async (ws) => (await db.query('select count(*)::int as n from events where workspace_id = $1', [ws])).rows[0].n;
const verified = async (c) => assert.equal(ok(await c.get('/api/audit/verify')).ok, true);

// An email to a list of everyone tagged `member`; → each address's own /bu link.
const listEmail = async (c, ws, label) => {
  const list = ok(await c.action('list.create', { name: `Members ${label}`, kind: 'filter', filter: { tag: 'member' } })).list;
  const sent = ok(await c.action('blast.send', { kind: 'eblast', subject: `Hello ${label}`, body: 'Hello there', audience: { list_id: list.id } }));
  const rows = (await db.query('select id, lower(email) as email from blast_recipients where blast_id = $1', [sent.blast.id])).rows;
  return (who) => `/bu/${rows.find((r) => r.email === mail(who)).id}`;
};
// A ladder that starts on the `signer` tag; → the person's own /lu link.
const ladderLink = async (c, ws, person, label) => {
  const ladder = ok(await c.action('ladder.create', { name: `Thanks ${label}`, trigger: { kind: 'tag', ref: `signer-${label}` }, steps: [{ kind: 'wait', n: 1, unit: 'days' }, { kind: 'tag', tag: 'thanked' }] })).ladder;
  ok(await c.action('ladder.setActive', { id: ladder.id, active: true }));
  ok(await c.action('person.update', { id: person.id, tags: [...await tagsOf(person.id), `signer-${label}`] }));
  const run = (await db.query('select id from ladder_runs where workspace_id = $1 and ladder_id = $2 and person_id = $3', [ws, ladder.id, person.id])).rows[0];
  return `/lu/${run.id}`;
};

// What happens after the hold, the same for both links: the record gives up
// the address (the desk edits it), and a new one is imported with it, one is
// made at the desk, the campaign's website signs it up — none of them puts it
// back on the list or lets a list email, a newsletter or a ladder email reach it.
const heldAfterwards = async (c, ws, who) => {
  const address = mail(who);
  const before0 = (await db.query('select id from persons where workspace_id = $1 and lower(email) = $2 and deleted_at is null', [ws, address])).rows.map((r) => r.id);
  for (const id of before0) ok(await c.action('person.update', { id, email: mail(`${who}-moved`) }));
  const imp = await c.post('/api/data/import', { rows: [{ name: `${who} Imported`, email: address, phone: '604-555-0191' }] });
  assert.equal(imp.status, 200, JSON.stringify(imp.json));
  assert.equal(imp.json.created, 1, 'a new record with the address');
  const imported = (await db.query('select id, tags from persons where workspace_id = $1 and lower(email) = $2 and deleted_at is null', [ws, address])).rows;
  assert.equal(imported.length, 1);
  assert.deepEqual(await tagsOf(imported[0].id), [], 'the new record carries no tag of its own…');
  const desk = await c.createPerson(`${who} Desk`, { email: address });
  for (const id of [imported[0].id, desk.id]) {
    for (const kind of ['eblast', 'newsletter', 'ladder']) {
      assert.equal(await whyNot(db, 'email', kind, { workspaceId: ws, email: address, tags: [], personId: id }), 'unsubscribed', `…and still no ${kind} reaches it`);
    }
  }
  // A list email to everyone tagged member: the imported one, tagged now, is
  // left out; someone else with the tag still gets it.
  ok(await c.action('person.update', { id: imported[0].id, tags: ['member'] }));
  await c.createPerson(`${who} Control`, { email: mail(`${who}-control`), tags: ['member'] });
  const list = ok(await c.action('list.create', { name: `After ${who}`, kind: 'filter', filter: { tag: 'member' } })).list;
  const sent = ok(await c.action('blast.send', { kind: 'eblast', subject: `After ${who}`, body: 'Hi', audience: { list_id: list.id } }));
  const to = (await db.query('select lower(email) as email from blast_recipients where blast_id = $1', [sent.blast.id])).rows.map((r) => r.email);
  assert.ok(!to.includes(address), 'no list email to the imported record');
  assert.ok(to.includes(mail(`${who}-control`)), 'the control did get it');
  // The desk's Add: only they can rejoin.
  const add = await c.action('subscription.add', { email: address });
  assert.equal(add.status, 409);
  assert.match(add.json.error, /^Unsubscribed on [A-Z][a-z]{2} \d{1,2} — only they can rejoin$/);
  // The campaign's website, its newsletter box ticked: still off.
  const key = ok(await c.action('intake.key.create', { name: `Website ${who}` })).key;
  const res = await app.request('/in/v1/people', {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: `${who} Website`, email: address, newsletter: true }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await subOf(ws, address)).status, 'unsubscribed', 'typing the address into a form does not put it back');
};

before(async () => {
  db = await freshDb();
});

test('/bu, never on the list: do-not-email as before, and a list row that holds the no; the page is the same as for someone on it', async () => {
  const { c, ws } = await campaign('Bu');
  const ana = await c.createPerson('Ana Example', { email: mail('ana'), tags: ['member'] });
  const ben = await c.createPerson('Ben Example', { email: mail('ben'), tags: ['member'] });
  const bea = await c.createPerson('Bea Example', { email: mail('ben').toUpperCase(), tags: [] }); // a household: one address
  ok(await c.action('subscription.add', { email: mail('ana'), name: 'Ana Example' }));
  const link = await listEmail(c, ws, 'one');
  assert.equal(await subOf(ws, mail('ben')), undefined, 'Ben was never on the list');

  const onList = await click(link('ana'));
  const never = await click(link('ben'));
  assert.deepEqual([onList.status, never.status], [200, 200]);
  assert.equal(never.text, onList.text, 'the page never says whether they were on file');

  // Ana, on the list: as before — her row is marked, her record left alone.
  assert.equal((await subOf(ws, mail('ana'))).status, 'unsubscribed');
  // Ben: the tag on everyone with the address, as before…
  assert.ok((await tagsOf(ben.id)).includes('do-not-email'));
  assert.ok((await tagsOf(bea.id)).includes('do-not-email'));
  // …and now the row that holds it.
  const held = await subOf(ws, mail('ben'));
  assert.deepEqual([held.status, held.source], ['unsubscribed', 'blast-unsubscribe']);
  assert.ok(held.unsubscribed_at, 'dated');
  assert.deepEqual((await nos(ws, mail('ben'))).map((r) => [r.person_id, r.source]).sort(),
    [[ben.id, 'blast-unsubscribe'], [bea.id, 'blast-unsubscribe']].sort(), 'one no for each of them, no more');
  const ev = (await db.query(
    "select actor_id, action, payload from events where workspace_id = $1 and entity_type = 'subscription' and entity_id = $2", [ws, held.id],
  )).rows;
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0].actor_id, ev[0].action, ev[0].payload.status, ev[0].payload.email], [null, 'public.unsubscribe', 'unsubscribed', mail('ben')]);

  // A second click: nothing more is written.
  const n = await eventCount(ws);
  assert.equal((await click(link('ben'))).text, never.text);
  assert.equal(await eventCount(ws), n, 'a second click writes nothing');

  await heldAfterwards(c, ws, 'ben');
  await verified(c);
});

test('/bu after the record is gone (merged away, deleted): the address is still held', async () => {
  const { c, ws } = await campaign('Gone');
  const cal = await c.createPerson('Cal Example', { email: mail('cal'), tags: ['member'] });
  const link = await listEmail(c, ws, 'gone');
  // The record is set aside after the email went (a merge keeps it hidden this way).
  await db.query('update persons set deleted_at = now() where id = $1', [cal.id]);
  assert.equal((await click(link('cal'))).status, 200);
  assert.deepEqual([(await subOf(ws, mail('cal'))).status, (await subOf(ws, mail('cal'))).source], ['unsubscribed', 'blast-unsubscribe']);
  assert.deepEqual(await nos(ws, mail('cal')), [{ person_id: null, source: 'blast-unsubscribe' }], 'the no is on the record by address');
  await heldAfterwards(c, ws, 'cal');
  await verified(c);
});

test('/lu, never on the list: do-not-email as before, and a list row that holds the no; on the list, unchanged', async () => {
  const { c, ws } = await campaign('Lu');
  const dee = await c.createPerson('Dee Example', { email: mail('dee'), tags: [] });
  const eli = await c.createPerson('Eli Example', { email: mail('eli'), tags: [] });
  ok(await c.action('subscription.add', { email: mail('eli'), name: 'Eli Example' }));
  const deeLink = await ladderLink(c, ws, dee, 'dee');
  const eliLink = await ladderLink(c, ws, eli, 'eli');

  const never = await click(deeLink);
  const onList = await click(eliLink);
  assert.deepEqual([never.status, onList.status], [200, 200]);
  // The two pages differ only by neither: same campaign, same words.
  assert.equal(never.text, onList.text, 'the page never says whether they were on file');

  assert.equal((await subOf(ws, mail('eli'))).status, 'unsubscribed');
  assert.deepEqual(await tagsOf(eli.id), ['signer-eli'], 'on the list: the list row says it, nothing else');
  assert.ok((await tagsOf(dee.id)).includes('do-not-email'));
  const held = await subOf(ws, mail('dee'));
  assert.deepEqual([held.status, held.source], ['unsubscribed', 'ladder-unsubscribe']);
  assert.ok(held.unsubscribed_at);
  assert.deepEqual((await nos(ws, mail('dee'))).map((r) => [r.person_id, r.source]), [[dee.id, 'ladder-unsubscribe']], 'one no, on her record');

  // Opening the link again says so without asking; a second click writes nothing.
  const again = await app.request(deeLink);
  assert.match(await again.text(), /Unsubscribed\./);
  const n = await eventCount(ws);
  assert.equal((await click(deeLink)).text, never.text);
  assert.equal(await eventCount(ws), n);

  await heldAfterwards(c, ws, 'dee');
  await verified(c);
});

test('two campaigns in one database: a hold in one never touches the other’s list or records with the same address', async () => {
  const a = await campaign('North');
  const b = await campaign('South');
  // The same two addresses in both: one on B's list, one on neither.
  for (const { c } of [a, b]) {
    await c.createPerson('Fay Example', { email: mail('fay'), tags: ['member'] });
    await c.createPerson('Gus Example', { email: mail('gus'), tags: ['member'] });
  }
  ok(await b.c.action('subscription.add', { email: mail('fay'), name: 'Fay Example' }));
  const gusB = (await db.query('select id from persons where workspace_id = $1 and lower(email) = $2', [b.ws, mail('gus')])).rows[0];
  const fayB = (await db.query('select id from persons where workspace_id = $1 and lower(email) = $2', [b.ws, mail('fay')])).rows[0];
  const before0 = await eventCount(b.ws);

  // In A: Fay by a list email's link, Gus by a ladder email's.
  const link = await listEmail(a.c, a.ws, 'north');
  assert.equal((await click(link('fay'))).status, 200);
  const gusA = (await db.query('select id from persons where workspace_id = $1 and lower(email) = $2', [a.ws, mail('gus')])).rows[0];
  assert.equal((await click(await ladderLink(a.c, a.ws, gusA, 'north'))).status, 200);
  for (const who of ['fay', 'gus']) assert.equal((await subOf(a.ws, mail(who))).status, 'unsubscribed', `${who}: held in A`);

  // B: nothing changed.
  assert.equal(await eventCount(b.ws), before0, 'not one event in B');
  assert.equal((await subOf(b.ws, mail('fay'))).status, 'subscribed');
  assert.equal(await subOf(b.ws, mail('gus')), undefined);
  assert.deepEqual(await tagsOf(gusB.id), ['member']);
  assert.deepEqual(await tagsOf(fayB.id), ['member']);
  assert.deepEqual(await nos(b.ws, mail('gus')), []);
  assert.equal(await whyNot(db, 'email', 'newsletter', { workspaceId: b.ws, email: mail('fay'), tags: ['member'], personId: fayB.id }), null);
  assert.equal(await whyNot(db, 'email', 'eblast', { workspaceId: b.ws, email: mail('gus'), tags: ['member'], personId: gusB.id }), null);
  ok(await b.c.action('subscription.add', { email: mail('gus'), name: 'Gus Example' }), 'B’s desk can still add him');

  // And the other way: B's own link holds in B only.
  const before1 = await eventCount(a.ws);
  const linkB = await listEmail(b.c, b.ws, 'south');
  assert.equal((await click(linkB('gus'))).status, 200);
  assert.equal((await subOf(b.ws, mail('gus'))).status, 'unsubscribed');
  assert.equal(await eventCount(a.ws), before1, 'not one event in A');
  await verified(a.c);
  await verified(b.c);
});

test('a press release’s own link leaves the newsletter alone: no list row for someone never on it', async () => {
  const { c, ws } = await campaign('Press');
  const hal = await c.createPerson('Hal Example', { email: mail('hal'), tags: ['media'] });
  const sent = await c.action('media.send', { subject: 'Release', body: 'News' });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const rid = (await db.query('select id from blast_recipients where blast_id = $1', [sent.json.blast.id])).rows[0].id;
  assert.equal((await click(`/bu/${rid}`)).status, 200);
  assert.equal(await subOf(ws, mail('hal')), undefined, 'releases only');
  assert.ok(!(await tagsOf(hal.id)).includes('do-not-email'));
});

// The Subscribers report (Month / Joined / Left) counts people on the list:
// a hold is not someone who joined, nor someone who left. Someone who really
// subscribed and later unsubscribed still counts in both.
test('the Subscribers report: a /bu or /lu hold is neither Joined nor Left; a real subscriber who leaves still is', async () => {
  const { c, ws } = await campaign('Report');
  await c.createPerson('Ida Example', { email: mail('ida'), tags: ['member'] }); // stays on the list
  await c.createPerson('Jo Example', { email: mail('jo'), tags: ['member'] }); // joins, then leaves
  await c.createPerson('Kit Example', { email: mail('kit'), tags: ['member'] }); // never on it: /bu
  const lou = await c.createPerson('Lou Example', { email: mail('lou'), tags: [] }); // never on it: /lu
  ok(await c.action('subscription.add', { email: mail('ida'), name: 'Ida Example' }));
  ok(await c.action('subscription.add', { email: mail('jo'), name: 'Jo Example' }));
  const link = await listEmail(c, ws, 'report');
  assert.equal((await click(link('jo'))).status, 200);
  assert.equal((await click(link('kit'))).status, 200);
  assert.equal((await click(await ladderLink(c, ws, lou, 'report'))).status, 200);
  assert.equal((await subOf(ws, mail('kit'))).status, 'unsubscribed', 'Kit is held');
  assert.equal((await subOf(ws, mail('lou'))).status, 'unsubscribed', 'Lou is held');
  const month = (await db.query("select to_char(now(), 'YYYY-MM') as m")).rows[0].m;
  const r = ok(await c.get('/api/reports'));
  assert.deepEqual(r.reports.subscribers.rows, [[month, 2, 1]], 'Ida and Jo joined; Jo left; Kit and Lou neither');
});

// A website may say the no came a moment after this server's clock reads
// (its clock runs ahead; ext/intake/consent.js caps it at the request's
// time, which is after the write began). The hold still says unsubscribed
// from the write that makes it, so the report still leaves it out.
test('a hold whose time is given as later than the write is recorded at the write, and still left out of the report', async () => {
  const { c, ws } = await campaign('Ahead');
  const at = new Date(Date.now() + 3_600_000).toISOString();
  assert.ok(await holdOffList(db, ws, mail('max'), { source: 'website', at }, () => {}));
  const row = (await db.query('select created_at, unsubscribed_at from subscriptions where workspace_id = $1 and email = $2', [ws, mail('max')])).rows[0];
  assert.ok(new Date(row.unsubscribed_at) <= new Date(row.created_at), 'never later than the write');
  assert.deepEqual(ok(await c.get('/api/reports')).reports.subscribers.rows, [], 'nobody joined or left');
});
