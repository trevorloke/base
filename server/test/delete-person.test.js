// A manager can delete a person (ext/deletepeople): the switch, who may,
// the confirmation, money and the team's own records left out, History
// blanked with the chain intact, "never contact again" kept, phones, and
// many at once.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, Client, own, runTag } from './helpers.js';
import { verifyChain } from '../lib/events.js';
import { whyNot } from '../lib/reach.js';
import { deniedForEntry } from '../ext/operator/index.js';
import { ACTIONS } from '../actions/index.js';
import { MONEY_TABLES } from '../ext/deletepeople/registry.js';
import { rowMaker } from './delete-person-seed.js';

let db, mgr, ws, mgrId, staff, treasurer, vol, admin, other, otherWs;
const PASSWORD = 'northshore2026';
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const mail = (n) => `${n}+${runTag}@example.org`;
// A test phone left behind, as 604-555-0177 or 6045550177. A bare "555-0" is
// not looked for: a random id can hold it (…a555-0b12…), and then a record
// that keeps only ids would read as keeping a phone.
const PHONE = String.raw`555-0\d{3}(?![0-9a-f-])|604555\d{4}`;
const join = async (role, name) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`dp-${name}@example.org`), role }));
  const c = new Client();
  const j = ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
  return { client: c, id: j.user.id };
};
const preview = async (q, c = mgr) => c.get(`/api/people/delete/preview?${q}`);
const delOne = async (p, over = {}) => {
  const pre = ok(await preview(`person=${p.id}`), 'preview');
  return mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name, ...over });
};
const rowsOf = async (table, where, params) => (await db.query(`select * from ${table} where ${where}`, params)).rows;
const count = async (table, where, params) => Number((await db.query(`select count(*)::int as n from ${table} where ${where}`, params)).rows[0].n);

before(async () => {
  db = await freshDb();
  mgr = new Client();
  const up = (await mgr.signup({ workspaceName: 'Delete', jurisdiction: 'bc-municipal', password: PASSWORD })).json;
  ws = up.workspace.id;
  mgrId = up.user.id;
  ({ client: staff } = await join('staff', 'Sam'));
  ({ client: treasurer } = await join('treasurer', 'Tia'));
  ({ client: vol } = await join('volunteer', 'Vi'));
  const a = await join('staff', 'Ada');
  admin = a.client;
  ok(await mgr.action('permission.member.set', { user_id: a.id, grant: ['admin', 'people', 'data'], deny: [] }));
  other = new Client();
  otherWs = (await other.signup({ workspaceName: 'Next door' })).json.workspace.id;
});

test('the switch is off until a manager turns it on: no preview, no delete, for a manager too', async () => {
  const p = await mgr.createPerson('Off Example', { email: mail('off') });
  assert.equal((await preview(`person=${p.id}`)).status, 404);
  assert.equal((await mgr.action('person.delete', { person: p.id, token: 'preview.1.x', typed: p.name })).status, 404);
  assert.equal(ok(await mgr.get('/api/people/delete')).on, false);
  assert.equal(await count('persons', 'id = $1', [p.id]), 1);
  // Only a manager turns it on: not staff, not staff given the Admin area.
  for (const c of [staff, treasurer, vol, admin]) assert.equal((await c.action('workspace.deletePeople', { on: true })).status, 403);
  ok(await mgr.action('workspace.deletePeople', { on: true }));
  assert.equal(ok(await mgr.get('/api/people/delete')).on, true);
  const ev = (await rowsOf('events', "workspace_id = $1 and action = 'workspace.deletePeople'", [ws]))[0];
  assert.deepEqual(ev.payload, { delete_people: true });
});

test('who may: a manager only. Not staff, a treasurer, a volunteer, staff given Admin, a support visit or another campaign', async () => {
  const p = await mgr.createPerson('Guarded Example', { email: mail('guarded') });
  const pre = ok(await preview(`person=${p.id}`));
  for (const [name, c] of [['staff', staff], ['treasurer', treasurer], ['volunteer', vol], ['staff with Admin', admin]]) {
    assert.equal((await preview(`person=${p.id}`, c)).status, 403, `${name}: preview`);
    assert.equal((await c.get('/api/people/delete')).status, 403, `${name}: the switch`);
    assert.equal((await c.action('person.delete', { person: p.id, token: pre.token, typed: p.name })).status, 403, `${name}: delete`);
  }
  // Signed out.
  assert.equal((await new Client().get(`/api/people/delete/preview?person=${p.id}`)).status, 401);
  // Another campaign's manager, with its own switch on: not found, nothing removed.
  ok(await other.action('workspace.deletePeople', { on: true }));
  assert.equal((await preview(`person=${p.id}`, other)).status, 404);
  assert.equal((await other.action('person.delete', { person: p.id, token: pre.token, typed: p.name })).status, 409);
  // A base.win support visit: refused before any handler, and by the handler too.
  const visit = { entry: { nonce: 'n' }, role: 'manager' };
  for (const [m, path] of [['POST', '/api/actions/person.delete'], ['POST', '/api/actions/workspace.deletePeople'],
    ['GET', '/api/people/delete/preview'], ['POST', '/api/people/delete/preview'], ['GET', '/api/people/delete']]) {
    assert.equal(deniedForEntry(visit, m, path), true, `${m} ${path}`);
  }
  await assert.rejects(() => ACTIONS['person.delete'].handler(db, { ...visit, workspaceId: ws, user: { id: randomUUID() } }, { person: p.id, token: pre.token }, () => {}), { status: 403 });
  await assert.rejects(() => ACTIONS['workspace.deletePeople'].handler(db, { ...visit, workspaceId: ws, user: { id: randomUUID() } }, { on: false }, () => {}), { status: 403 });
  assert.equal(await count('persons', 'id = $1', [p.id]), 1);
});

test('the confirmation: the wrong name, a made-up token, a stale token and a changed set are refused, and nothing is removed', async () => {
  const p = await mgr.createPerson('Sam Sample', { email: mail('sam'), phone: '604-555-0142' });
  const pre = ok(await preview(`person=${p.id}`));
  assert.equal(pre.name, 'Sam Sample');
  assert.equal(pre.people, 1);
  const wrong = await mgr.action('person.delete', { person: p.id, token: pre.token, typed: 'Sam Simple' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.field, 'typed');
  assert.equal((await mgr.action('person.delete', { person: p.id, token: 'preview.99999999999999.abcdef', typed: p.name })).status, 409);
  // A token whose time was changed by hand no longer matches its signature.
  // (One that is simply too old: delete-person-edges.test.js moves the clock.)
  const [stage, , mac] = pre.token.split('.');
  assert.equal((await mgr.action('person.delete', { person: p.id, token: `${stage}.${Date.now() + 3600000}.${mac}`, typed: p.name })).status, 409, 'a token with its time changed');
  assert.equal((await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name, also_block: true })).status, 409, 'a choice the preview did not show');
  // A token for one person does not delete another.
  const q = await mgr.createPerson('Other Example');
  assert.equal((await mgr.action('person.delete', { person: q.id, token: pre.token, typed: q.name })).status, 409);
  // The set changed: a gift was logged since the preview.
  ok(await mgr.action('gift.log', { person_id: p.id, amount_cents: 2500, date: '2026-03-01', method: 'cheque' }));
  assert.equal((await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name })).status, 409);
  assert.equal(await count('persons', 'id = any($1::uuid[])', [[p.id, q.id]]), 2);
  assert.equal(await count('person_erasures', 'workspace_id = $1', [ws]), 0);
});

test('money: a gift, a voided gift, a receipt, a payment, a term or a pledge each block; and the database refuses a donor itself', async () => {
  const make = async (name) => mgr.createPerson(name, { email: mail(name.toLowerCase().replace(/\W/g, '')) });
  const gift = await make('Gift Example');
  ok(await mgr.action('gift.log', { person_id: gift.id, amount_cents: 2500, date: '2026-03-01', method: 'cheque' }));
  const voided = await make('Voided Example');
  const g = ok(await mgr.action('gift.log', { person_id: voided.id, amount_cents: 2500, date: '2026-03-01', method: 'cheque' })).gift;
  ok(await mgr.action('gift.void', { id: g.id }));
  const seed = await rowMaker(db, { ws, user: mgrId });
  const direct = {};
  for (const t of MONEY_TABLES.filter((x) => x !== 'gifts')) {
    direct[t] = await make(`${t} Example`);
    await seed.make(t, { person_id: direct[t].id });
  }
  assert.deepEqual(Object.keys(direct).sort(), ['gift_pledges', 'member_terms', 'receipts', 'stripe_checkouts', 'stripe_payments']);
  for (const p of [gift, voided, ...Object.values(direct)]) {
    const r = await preview(`person=${p.id}`);
    assert.equal(r.status, 409, `${p.name}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.blocked, 'money');
    assert.equal(r.json.token, undefined);
    assert.equal(r.json.left_out.money, 1);
  }
  assert.match((await preview(`person=${gift.id}`)).json.left_out.money_records.join(), /1 gift/);
  // The last line of defence: the database will not delete a donor's record.
  await assert.rejects(() => db.query('delete from persons where id = $1', [gift.id]), /foreign key|violates/i);
  assert.equal(await count('persons', 'id = any($1::uuid[])', [[gift.id, voided.id, ...Object.values(direct).map((p) => p.id)]]), 7);
});

test('the team: a member’s own record and a candidate’s are refused until they leave the team', async () => {
  const me = await mgr.createPerson('Vi Example', { email: own('dp-Vi@example.org').toUpperCase() });
  const r = await preview(`person=${me.id}`);
  assert.equal(r.status, 409);
  assert.equal(r.json.blocked, 'team');
  assert.match(r.json.error, /team member/);
  const cand = await mgr.createPerson('Cand Example', { email: mail('cand') });
  await db.query('insert into candidates (id, workspace_id, name, email, position) values ($1, $2, $3, $4, 1)', [randomUUID(), ws, 'Cand Example', mail('cand')]);
  const c = await preview(`person=${cand.id}`);
  assert.equal(c.json.blocked, 'team');
  assert.match(c.json.error, /candidate/);
  await db.query('update candidates set removed_at = now() where workspace_id = $1', [ws]);
  assert.equal((await preview(`person=${cand.id}`)).status, 200, 'off the team: may be deleted');
});

test('one person: gone from the tables, History blanked with the chain intact, the record says who and how many, never a name', async () => {
  const before0 = await verifyChain(db, ws);
  const p = await mgr.createPerson('Dana Deleted', { email: mail('dana'), phone: '604-555-0177', address: '77 Gone St', tags: ['petition'] });
  const keep = await mgr.createPerson('Kay Kept', { email: mail('kay'), phone: '604-555-0178', address: '78 Stay St' });
  ok(await mgr.action('contact.log', { person_id: p.id, channel: 'door', outcome: 'contacted', note: 'said hello to Dana' }));
  ok(await mgr.action('contact.log', { person_id: keep.id, channel: 'door', outcome: 'contacted', note: 'said hello to Kay' }));
  ok(await mgr.action('person.update', { id: p.id, tags: ['petition', 'lawn'] }));
  const list = ok(await mgr.action('list.create', { name: 'Both', kind: 'people', person_ids: [p.id, keep.id] }));
  // An earlier duplicate, made one with them: hidden today, and it goes too.
  const dupe = await mgr.createPerson('Dana Deleted', { email: mail('dana.old'), phone: '604-555-0179' });
  ok(await mgr.action('person.merge', { keep: p.id, drop: dupe.id }));

  const pre = ok(await preview(`person=${p.id}`));
  assert.equal(pre.people, 1);
  assert.equal(pre.merged, 1);
  assert.ok(pre.removed.some((r) => /1 door or call result/.test(r.say)), JSON.stringify(pre.removed));
  assert.ok(pre.removed.some((r) => /1 place on a list/.test(r.say)));
  const done = ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: '  dana   deleted ' }), 'delete');
  assert.equal(done.deleted, 1);
  assert.equal(done.remaining, 0);
  assert.equal(done.next, null);

  assert.equal(await count('persons', 'id = any($1::uuid[])', [[p.id, dupe.id]]), 0);
  assert.equal(await count('contacts', 'person_id = $1', [p.id]), 0);
  assert.equal(await count('contacts', 'person_id = $1', [keep.id]), 1);
  assert.deepEqual((await rowsOf('list_members', 'list_id = $1', [list.list?.id || list.id])).map((r) => r.person_id), [keep.id]);
  assert.deepEqual((await rowsOf('erased_persons', 'workspace_id = $1 and erase_id = $2', [ws, done.erase_id])).map((r) => r.person_id).sort(), [p.id, dupe.id].sort());

  // History: nothing of theirs can be read; the kept person's entries can.
  const log = await rowsOf('events', 'workspace_id = $1 order by seq', [ws]);
  const text = JSON.stringify(log.map((e) => e.payload));
  // The phones are looked for as 555-0177 and 5550177, the ways a number is
  // written: '0177' alone also turns up inside a random id (a uuid ending
  // in ...0179 failed this test about one run in twenty).
  for (const gone of ['Dana', mail('dana'), '555-0177', '5550177', '77 Gone St', mail('dana.old'), '555-0179', '5550179']) assert.ok(!text.includes(gone), `History still says ${gone}`);
  assert.ok(text.includes('said hello to Kay'));
  const blanked = log.filter((e) => e.erased_at);
  assert.ok(blanked.length >= 5, `${blanked.length} entries blanked`);
  for (const e of blanked) { assert.deepEqual(e.payload, { erased: true }); assert.equal(e.erase_id, done.erase_id); }
  const v = await verifyChain(db, ws);
  assert.deepEqual(v, { ok: true, checked: log.length, erased: blanked.length });
  assert.ok(v.checked > before0.checked);
  assert.equal(ok(await mgr.get('/api/audit/verify')).erased, blanked.length);

  // The record: who, when, how, counts. No name, email, phone or address.
  const rec = (await rowsOf('person_erasures', 'id = $1', [done.erase_id]))[0];
  assert.equal(rec.how, 'one');
  assert.equal(rec.people, 1);
  assert.equal(rec.removed.contacts, 1);
  assert.ok(!new RegExp(`Dana|example\\.org|${PHONE}|Gone St`).test(JSON.stringify(rec)));
  const summary = log.find((e) => e.entity_type === 'erasure');
  assert.equal(summary.payload.people, 1);
  assert.equal(summary.payload.entries, blanked.length);
  assert.ok(!new RegExp(`Dana|example\\.org|${PHONE}|Gone St`).test(JSON.stringify(summary.payload)));
  assert.deepEqual(log.filter((e) => e.entity_type === 'person' && e.op === 'void' && e.payload.erase_id).map((e) => e.entity_id).sort(), [p.id, dupe.id].sort());
  const last = ok(await mgr.get('/api/people/delete')).last[0];
  assert.equal(last.people, 1);
  assert.equal(last.how, 'one');

  // An old link says so, to a manager and a volunteer alike, and never the name.
  for (const c of [mgr, vol, staff]) {
    const r = await c.get(`/api/persons/${p.id}`);
    assert.equal(r.status, 410);
    assert.deepEqual(r.json, { error: 'This person was deleted', deleted: true });
  }
  // The export: not there, hidden or otherwise.
  const exp = JSON.stringify(ok(await mgr.get('/api/export')));
  for (const gone of ['Dana', mail('dana'), '77 Gone St', mail('dana.old')]) assert.ok(!exp.includes(gone), `the export still says ${gone}`);
  assert.ok(exp.includes('Kay Kept'));
});

test('History: an entry changed and marked erased by hand, with no delete on record, fails verification', async () => {
  const p = await mgr.createPerson('Tamper Example');
  const ev = (await rowsOf('events', "workspace_id = $1 and entity_id = $2", [ws, p.id]))[0];
  await db.query(`update events set payload = '{"erased":true}', erased_at = now(), erase_id = $3 where workspace_id = $1 and seq = $2`, [ws, ev.seq, randomUUID()]);
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'erased');
  assert.equal(v.brokenAt, Number(ev.seq));
  // Nor by borrowing a real delete's id: the delete recorded how many entries it blanked.
  const real = (await rowsOf('person_erasures', 'workspace_id = $1', [ws]))[0];
  await db.query('update events set erase_id = $3 where workspace_id = $1 and seq = $2', [ws, ev.seq, real.id]);
  assert.equal((await verifyChain(db, ws)).reason, 'erased');
  // A marked entry that still carries details is refused outright.
  await db.query(`update events set payload = '{"name":"x"}' where workspace_id = $1 and seq = $2`, [ws, ev.seq]);
  assert.equal((await verifyChain(db, ws)).reason, 'erased');
  // Put back as it was: the books verify again.
  await db.query('update events set payload = $3::jsonb, erased_at = null, erase_id = null where workspace_id = $1 and seq = $2', [ws, ev.seq, JSON.stringify(ev.payload)]);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('phones: a queued knock for a deleted person, and a queued "new person" with a deleted id, are answered 410 and never bring them back', async () => {
  const id = randomUUID();
  const made = ok(await mgr.action('person.create', { id, name: 'Phone Made', phone: '604-555-0190' }));
  assert.equal(made.person.id, id);
  const res = await app0().request('/api/brief', { headers: { cookie: mgr.cookie } });
  const stamp0 = res.headers.get('x-people-deleted-at');
  ok(await delOne({ id, name: 'Phone Made' }));
  // Every signed-in answer now carries when the campaign last deleted people.
  const after = (await app0().request('/api/brief', { headers: { cookie: vol.cookie } })).headers.get('x-people-deleted-at');
  assert.ok(after && after !== stamp0 && !Number.isNaN(Date.parse(after)), `${stamp0} → ${after}`);
  for (const c of [mgr, staff]) {
    const again = await c.action('person.create', { id, name: 'Phone Made', phone: '604-555-0190' });
    assert.equal(again.status, 410);
    assert.deepEqual(again.json, { error: 'This person was deleted from the campaign', deleted: true });
  }
  assert.equal((await vol.action('contact.log', { person_id: id, channel: 'door', outcome: 'no_answer', client_id: randomUUID() })).status, 410);
  assert.equal((await mgr.action('person.update', { id, tags: ['x'] })).status, 410);
  assert.equal((await mgr.action('sign.place', { person_id: id, kind: 'lawn' })).status, 410);
  assert.equal(await count('persons', 'id = $1', [id]), 0);
  // The campaign next door never deleted anyone: no stamp, and the same id is free there.
  assert.equal((await app0().request('/api/brief', { headers: { cookie: other.cookie } })).headers.get('x-people-deleted-at'), null);
});

test('never contacted again: each "no" on a deleted record still holds for a later import of the same address and number', async () => {
  const cases = [
    { name: 'tag do-not-contact', tags: ['Do-Not-Contact'], blocked: { email: true, text: true, call: true } },
    { name: 'tag do-not-email', tags: ['do-not-email'], blocked: { email: true, text: false, call: false } },
    { name: 'tag do-not-text', tags: ['do-not-text'], blocked: { email: false, text: true, call: false } },
    { name: 'tag do-not-call', tags: ['do-not-call'], blocked: { email: false, text: false, call: true } },
    { name: 'no signal at all', tags: [], blocked: { email: false, text: false, call: false } },
    { name: 'the also-never-contact tick', tags: [], tick: true, blocked: { email: true, text: true, call: true } },
    { name: 'stop in words', tags: [], seed: 'stop', blocked: { email: false, text: true, call: false } },
    { name: 'no to texts on a form', tags: [], seed: 'consent', blocked: { email: false, text: false, call: false }, ladder: true },
    { name: 'left the media list by its link', tags: [], seed: 'media', blocked: { email: false, text: false, call: false }, press: true },
  ];
  let i = 0;
  for (const c of cases) {
    i += 1;
    const email = mail(`never${i}`);
    const phone = `604-555-02${String(i).padStart(2, '0')}`;
    const p = await mgr.createPerson(`Never ${i}`, { email, phone, tags: c.tags });
    if (c.seed === 'stop') {
      const conv = randomUUID();
      const e164 = `+1${phone.replace(/\D/g, '')}`;
      await db.query('insert into texting_conversations (id, workspace_id, person_id, phone) values ($1, $2, $3, $4)', [conv, ws, p.id, e164]);
      await db.query(`insert into texting_messages (id, workspace_id, conversation_id, direction, phone, body, keyword, status) values ($1, $2, $3, 'in', $4, 'please stop texting me', 'asks_stop', 'received')`,
        [randomUUID(), ws, conv, e164]);
    }
    if (c.seed === 'consent') await db.query(`insert into consent_events (id, workspace_id, person_id, channel, granted, source) values ($1, $2, $3, 'sms', false, 'test')`, [randomUUID(), ws, p.id]);
    if (c.seed === 'media') await db.query(`insert into media_contacts (workspace_id, person_id, left_at, left_how) values ($1, $2, now(), 'link')`, [ws, p.id]);
    const pre = ok(await preview(`person=${p.id}${c.tick ? '&also_block=1' : ''}`), c.name);
    ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name, also_block: Boolean(c.tick) }), c.name);
    // Imported again later: the same address and number, a fresh record, no tags.
    const imp = await mgr.post('/api/data/import', { rows: [{ name: `Back ${i}`, email, phone }] });
    assert.equal(imp.status, 200, JSON.stringify(imp.json));
    const back = (await rowsOf('persons', 'workspace_id = $1 and lower(email) = lower($2)', [ws, email]))[0];
    assert.ok(back && back.id !== p.id, c.name);
    const who = { workspaceId: ws, personId: back.id, email, phone, tags: [] };
    assert.equal(await whyNot(db, 'email', 'list', who), c.blocked.email ? 'blocked' : null, `${c.name}: email to a list`);
    assert.equal(await whyNot(db, 'email', 'direct', who), c.blocked.email ? 'blocked' : null, `${c.name}: one person’s email`);
    assert.equal(await whyNot(db, 'email', 'self', who), null, `${c.name}: a link they ask for themselves always goes`);
    assert.equal(await whyNot(db, 'text', 'list', who), c.blocked.text ? 'blocked' : null, `${c.name}: text`);
    assert.equal(await whyNot(db, 'call', 'bank', who), c.blocked.call ? 'blocked' : null, `${c.name}: call`);
    if (c.ladder) assert.equal(await whyNot(db, 'text', 'ladder', who), 'blocked', `${c.name}: a ladder’s text`);
    if (c.press) assert.equal(await whyNot(db, 'email', 'press', who), 'blocked', `${c.name}: a press release`);
    // And as lists count it (the same rule as SQL over rows).
    const listed = ok(await mgr.get('/api/persons?reach=call&q=' + encodeURIComponent(`Back ${i}`))).persons.length;
    assert.equal(listed, c.blocked.call ? 0 : 1, `${c.name}: who a call list names`);
  }
  // What a block holds: a fingerprint, never the address or the number.
  const blocks = await rowsOf('contact_blocks', 'workspace_id = $1', [ws]);
  assert.ok(blocks.length >= 9);
  assert.ok(!new RegExp(`example\\.org|${PHONE}|@`).test(JSON.stringify(blocks)));
  for (const b of blocks) assert.match(b.key_hash, /^[0-9a-f]{64}$/);
  // The export carries the blocks and never the campaign's key.
  const exp = ok(await mgr.get('/api/export'));
  assert.equal(exp.contact_blocks.length, blocks.length);
  assert.equal(exp.contact_block_keys, undefined);
  // Next door, the same address is free: blocks are one campaign's.
  assert.equal(await whyNot(db, 'email', 'list', { workspaceId: otherWs, email: mail('never1'), tags: [] }), null);
});

test('the existing lists stay: an unsubscribed address keeps its row (name blanked), a bounce and a STOP stay; a subscribed row goes', async () => {
  const p = await mgr.createPerson('Unsub Example', { email: mail('unsub'), phone: '604-555-0301' });
  const q = await mgr.createPerson('Sub Example', { email: mail('sub') });
  await db.query(`insert into subscriptions (id, workspace_id, email, name, status, unsubscribed_at) values ($1, $2, $3, 'Unsub Example', 'unsubscribed', now())`, [randomUUID(), ws, mail('unsub')]);
  await db.query(`insert into subscriptions (id, workspace_id, email, name, status) values ($1, $2, $3, 'Sub Example', 'subscribed')`, [randomUUID(), ws, mail('sub')]);
  await db.query(`insert into email_suppressions (id, workspace_id, email, reason, source) values ($1, $2, $3, 'bounce', 'test')`, [randomUUID(), ws, mail('unsub')]);
  await db.query(`insert into texting_optouts (id, workspace_id, phone, opted_out, keyword) values ($1, $2, '+16045550301', true, 'STOP')`, [randomUUID(), ws]);
  const pre = ok(await preview(`person=${p.id}`));
  assert.deepEqual({ unsubscribed: pre.kept.unsubscribed, bounced: pre.kept.bounced, stop: pre.kept.stop }, { unsubscribed: 1, bounced: 1, stop: 1 });
  ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name }));
  ok(await delOne(q));
  const subs = await rowsOf('subscriptions', 'workspace_id = $1 and email = any($2::text[])', [ws, [mail('unsub'), mail('sub')]]);
  assert.deepEqual(subs.map((s) => [s.email, s.status, s.name]), [[mail('unsub'), 'unsubscribed', null]]);
  assert.equal(await count('email_suppressions', 'workspace_id = $1 and email = $2', [ws, mail('unsub')]), 1);
  assert.equal(await count('texting_optouts', "workspace_id = $1 and phone = '+16045550301'", [ws]), 1);
  assert.equal(await whyNot(db, 'email', 'list', { workspaceId: ws, email: mail('unsub'), tags: [] }), 'suppressed');
  assert.equal(await whyNot(db, 'text', 'list', { workspaceId: ws, phone: '604-555-0301', tags: [] }), 'opted_out');
});

test('a block is lifted by the person only: START by text', async () => {
  const p = await mgr.createPerson('Start Example', { phone: '604-555-0310', tags: ['do-not-text'] });
  ok(await delOne(p));
  const who = { workspaceId: ws, phone: '604-555-0310', tags: [] };
  assert.equal(await whyNot(db, 'text', 'list', who), 'blocked');
  const { applyOptOut } = await import('../ext/texting/store.js');
  await db.transaction((tx) => applyOptOut(tx, () => {}, ws, '+16045550310', { out: false, keyword: 'START' }));
  assert.equal(await whyNot(db, 'text', 'list', who), null);
  // (That START leaves a call block standing: delete-person-edges.test.js.)
});

test('signs: a requested sign goes; an installed one stays as a bare address with no person and no note', async () => {
  const p = await mgr.createPerson('Sign Example', { address: '5 Lawn Rd' });
  const a = randomUUID(); const b = randomUUID();
  await db.query(`insert into signs (id, workspace_id, person_id, address, kind, status, note) values ($1, $2, $3, '5 Lawn Rd', 'lawn', 'requested', 'ask Sign Example first')`, [a, ws, p.id]);
  await db.query(`insert into signs (id, workspace_id, person_id, address, kind, status, note) values ($1, $2, $3, '5 Lawn Rd', 'large', 'installed', 'Sign Example says by the gate')`, [b, ws, p.id]);
  const pre = ok(await preview(`person=${p.id}`));
  assert.equal(pre.kept.signs, 1);
  ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name }));
  const left = await rowsOf('signs', 'id = any($1::uuid[])', [[a, b]]);
  assert.deepEqual(left.map((s) => [s.id, s.person_id, s.address, s.note, s.status]), [[b, null, '5 Lawn Rd', null, 'installed']]);
});

test('many at once, a selection: the groups, the count typed, the password, 501 refused', async () => {
  const plain = [];
  for (let i = 0; i < 4; i += 1) plain.push(await mgr.createPerson(`Batch ${i}`, { email: mail(`batch${i}`) }));
  const knocked = await mgr.createPerson('Batch Knocked', { email: mail('batchk') });
  ok(await mgr.action('contact.log', { person_id: knocked.id, channel: 'door', outcome: 'contacted' }));
  const donor = await mgr.createPerson('Batch Donor');
  ok(await mgr.action('gift.log', { person_id: donor.id, amount_cents: 2500, date: '2026-03-01', method: 'cheque' }));
  const member = await mgr.createPerson('Batch Member', { email: own('dp-Sam@example.org') });
  const ids = [...plain, knocked, donor, member].map((p) => p.id);

  assert.equal((await mgr.post('/api/people/delete/preview', { ids: Array.from({ length: 501 }, () => randomUUID()) })).status, 400);
  assert.equal((await mgr.action('person.delete', { ids: Array.from({ length: 501 }, () => randomUUID()), token: 'x', typed: '501' })).status, 400);
  assert.equal((await staff.post('/api/people/delete/preview', { ids })).status, 403);

  const pre = ok(await mgr.post('/api/people/delete/preview', { ids }));
  assert.equal(pre.people, 4, 'only people with nothing of the campaign’s own are ticked');
  assert.deepEqual(pre.left_out, { money: 1, money_records: ['1 gift', '1 receipt'], team: 1, team_what: ['a team member'], records: 1, not_found: 0 });
  assert.equal(pre.active, 1);
  assert.deepEqual(pre.active_kinds, { 'knocks and calls': 1 });
  assert.equal(pre.name, undefined, 'many at once names nobody');
  assert.ok(!JSON.stringify(pre).includes('Batch'));

  const withRec = ok(await mgr.post('/api/people/delete/preview', { ids, with_records: true }));
  assert.equal(withRec.people, 5);
  // The first preview's token does not carry the wider choice.
  assert.equal((await mgr.action('person.delete', { ids, token: pre.token, typed: '5', password: PASSWORD, with_records: true })).status, 409);
  const wrongCount = await mgr.action('person.delete', { ids, token: withRec.token, typed: '4', password: PASSWORD, with_records: true });
  assert.equal(wrongCount.status, 400);
  const noPass = await mgr.action('person.delete', { ids, token: withRec.token, typed: '5', with_records: true });
  assert.equal(noPass.status, 403);
  assert.equal(noPass.json.field, 'password');
  assert.equal((await mgr.action('person.delete', { ids, token: withRec.token, typed: '5', password: 'not-the-password', with_records: true })).status, 403);
  assert.equal(await count('persons', 'id = any($1::uuid[])', [ids]), 7, 'nothing removed by a refusal');

  const done = ok(await mgr.action('person.delete', { ids, token: withRec.token, typed: '5', password: PASSWORD, with_records: true }));
  assert.equal(done.deleted, 5);
  assert.deepEqual((await rowsOf('persons', 'id = any($1::uuid[])', [ids])).map((p) => p.name).sort(), ['Batch Donor', 'Batch Member']);
  const rec = (await rowsOf('person_erasures', 'id = $1', [done.erase_id]))[0];
  assert.equal(rec.how, 'selection');
  assert.equal(rec.people, 5);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('many at once, a list: its members now, run in parts with a running token; a change part-way stops it', async () => {
  const { PART } = await import('../ext/deletepeople/erase.js');
  const total = PART + 3;
  const rows = Array.from({ length: total }, (_, i) => ({ name: `Listed ${String(i).padStart(4, '0')}`, email: mail(`listed${i}`), tags: 'old-file' }));
  const imp = ok(await mgr.post('/api/data/import', { rows }));
  assert.equal(imp.created, total);
  const list = ok(await mgr.action('list.create', { name: 'Old file', kind: 'filter', filter: { tag: 'old-file' } }));
  const listId = list.list?.id || list.id;
  const pre = ok(await preview(`list=${listId}`));
  assert.equal(pre.people, total);
  assert.equal(pre.parts, 2);
  const first = ok(await mgr.action('person.delete', { list: listId, token: pre.token, typed: String(total), password: PASSWORD }));
  assert.equal(first.deleted, PART);
  assert.equal(first.remaining, 3);
  assert.ok(first.next);
  // The preview's token is spent: the set is no longer the one it named.
  assert.equal((await mgr.action('person.delete', { list: listId, token: pre.token, typed: String(total), password: PASSWORD })).status, 409);
  // Someone joins the list part-way: the run stops and asks for a fresh look.
  const late = await mgr.createPerson('Listed Late', { tags: ['old-file'] });
  assert.equal((await mgr.action('person.delete', { list: listId, token: first.next })).status, 409);
  ok(await mgr.action('person.update', { id: late.id, tags: [] }));
  // Carried on with the running token: no name to type again, no password.
  const second = ok(await mgr.action('person.delete', { list: listId, token: first.next }));
  assert.equal(second.deleted, 3);
  assert.equal(second.remaining, 0);
  assert.equal(second.next, null);
  assert.equal(await count('persons', "workspace_id = $1 and name like 'Listed 0%'", [ws]), 0);
  const recs = await rowsOf('person_erasures', "workspace_id = $1 and how = 'list' order by at", [ws]);
  assert.deepEqual(recs.map((r) => [r.people, r.source_ref]), [[PART, listId], [3, listId]]);
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
});

test('an import on record: delete takes the people it created, never the ones it only added details to', async () => {
  const onFile = await mgr.createPerson('Already Here', { email: mail('already') });
  const batch = randomUUID();
  const one = ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Already Here', email: mail('already'), phone: '604-555-0401' }, { name: 'New One', email: mail('new1') }] }));
  const two = ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'New Two', email: mail('new2') }] }));
  assert.equal(one.import_id, batch);
  assert.equal(two.import_id, batch);
  const listed = ok(await mgr.get('/api/people/delete/imports')).imports.find((i) => i.id === batch);
  assert.deepEqual({ rows: listed.rows, created: listed.created, filled: listed.filled, still: listed.still }, { rows: 3, created: 2, filled: 1, still: 2 });
  assert.equal((await staff.get('/api/people/delete/imports')).status, 403);
  // Another campaign cannot name this import.
  assert.equal((await preview(`import=${batch}`, other)).status, 404);
  const pre = ok(await preview(`import=${batch}`));
  assert.equal(pre.people, 2);
  const done = ok(await mgr.action('person.delete', { import: batch, token: pre.token, typed: '2', password: PASSWORD }));
  assert.equal(done.deleted, 2);
  const still = (await rowsOf('persons', 'id = $1', [onFile.id]))[0];
  assert.equal(still.name, 'Already Here');
  assert.equal(still.phone, '604-555-0401', 'what the import added to someone already on file stays: taking it back is separate work');
  assert.equal(await count('persons', 'workspace_id = $1 and email = any($2::text[])', [ws, [mail('new1'), mail('new2')]]), 0);
  assert.equal((await rowsOf('person_erasures', 'id = $1', [done.erase_id]))[0].how, 'import');
});

test('the campaign next door is untouched, and its switch is its own', async () => {
  assert.equal(await count('person_erasures', 'workspace_id = $1', [otherWs]), 0);
  assert.equal(await count('erased_persons', 'workspace_id = $1', [otherWs]), 0);
  assert.equal(await count('events', 'workspace_id = $1 and erased_at is not null', [otherWs]), 0);
  assert.equal((await verifyChain(db, otherWs)).erased, 0);
  ok(await mgr.action('workspace.deletePeople', { on: false }));
  const p = await mgr.createPerson('Off Again');
  assert.equal((await preview(`person=${p.id}`)).status, 404);
  assert.equal(ok(await other.get('/api/people/delete')).on, true);
});

// The app itself, for a request whose response headers matter.
function app0() { return appRef; }
let appRef;
before(async () => { ({ app: appRef } = await import('../index.js')); });
