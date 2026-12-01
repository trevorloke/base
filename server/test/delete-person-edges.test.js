// A manager can delete a person (ext/deletepeople): the harder cases.
//
//   · a "no" kept at delete holds at CallHub too, and against a website form
//   · a block that held for one sender is widened by a later, wider "no"
//   · someone who shares an address or a number with the person is untouched
//   · an address the person used earlier, and rows that carry only their
//     address or number, go too
//   · History of a row that was removed before the delete is blanked
//   · many at once: anything the campaign did itself needs its own tick
//   · a write that names several people goes on without the deleted ones
//   · an import's id is its own maker's, for an hour
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, Client, own, runTag } from './helpers.js';
import { app } from '../index.js';
import { verifyChain } from '../lib/events.js';
import { whyNot } from '../lib/reach.js';
import { overToldOf, untoldOf, syncDnc, newTally } from '../ext/callhub/dnc.js';
import { audienceOf, notToCall, notToCallAmong } from '../ext/callhub/people.js';
import { consentFromForm, emailOn } from '../ext/site/consent.js';
import { applyOptOut } from '../ext/texting/store.js';
import { rowMaker } from './delete-person-seed.js';

let db, mgr, ws, mgrId, staff;
const PASSWORD = 'northshore2026';
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const mail = (n) => `${n}+${runTag}@example.org`;
const preview = (q) => mgr.get(`/api/people/delete/preview?${q}`);
const delOne = async (p, { tick = false } = {}) => {
  const pre = ok(await preview(`person=${p.id}${tick ? '&also_block=1' : ''}`), 'preview');
  return { pre, done: ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name, also_block: tick }), 'delete') };
};
const rowsOf = async (table, where, params) => (await db.query(`select * from ${table} where ${where}`, params)).rows;
const count = async (table, where, params) => Number((await db.query(`select count(*)::int as n from ${table} where ${where}`, params)).rows[0].n);
const form = (over) => ({ personId: null, name: 'x', email: null, phone: null, wantsEmail: false, wantsSms: false, source: 'form', wording: { email: 'yes', sms: 'yes' }, ...over });

before(async () => {
  db = await freshDb();
  mgr = new Client();
  const up = (await mgr.signup({ workspaceName: 'Edges', jurisdiction: 'bc-municipal', password: PASSWORD })).json;
  ws = up.workspace.id; mgrId = up.user.id;
  const inv = ok(await mgr.action('member.invite', { email: own('edge-staff@example.org'), role: 'staff' }));
  staff = new Client();
  ok(await staff.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'join-pass-123' }));
  ok(await mgr.action('workspace.deletePeople', { on: true }));
});

test('CallHub: a number kept as never call stays on CallHub’s list after the delete, and a later import of it is left out of a push', async () => {
  const p = await mgr.createPerson('Dnc One', { phone: '604-555-0611', tags: ['do-not-call'] });
  await db.query("insert into callhub_dnc (workspace_id, phone, category, entry) values ($1, '+16045550611', 1, 'entry-1')", [ws]);
  assert.deepEqual(await overToldOf(db, ws), []);
  await delOne(p);
  // Nothing is taken off CallHub's list, and nothing new is asked of it.
  assert.deepEqual(await overToldOf(db, ws), [], 'the number would come off CallHub’s do-not-call list');
  assert.deepEqual(await untoldOf(db, ws), []);
  const tally = newTally();
  const left = await syncDnc(db, ws, { budget: 50, tally, act: (fn) => db.transaction((tx) => fn(tx, () => {})), book: async () => { throw new Error('CallHub was asked'); } });
  assert.equal(left, 0);
  assert.deepEqual(tally, newTally());
  assert.equal(await count('callhub_dnc', "workspace_id = $1 and phone = '+16045550611' and category = 1", [ws]), 1);
  assert.equal((await notToCallAmong(db, ws, ['+16045550611'])).get('+16045550611'), 1);
  // The same number comes back in a file: no push sends it to the dialer.
  ok(await mgr.post('/api/data/import', { rows: [{ name: 'Dnc Back', phone: '604-555-0611' }, { name: 'Free Back', phone: '604-555-0612' }] }));
  const back = await rowsOf('persons', "workspace_id = $1 and name in ('Dnc Back', 'Free Back') order by name", [ws]);
  assert.equal(await whyNot(db, 'call', 'bank', { workspaceId: ws, personId: back[0].id, phone: back[0].phone, tags: [] }), 'blocked');
  const a = audienceOf(back, await notToCall(db, ws));
  assert.deepEqual({ people: a.people, leftOut: a.leftOut, numbers: a.numbers.map((x) => x.phone) }, { people: 1, leftOut: 1, numbers: ['+16045550612'] });
  // The tick ("also never contact") holds calls and texts there, as do-not-contact did.
  const q = await mgr.createPerson('Dnc Two', { phone: '604-555-0613' });
  await delOne(q, { tick: true });
  assert.equal((await notToCallAmong(db, ws, ['+16045550613'])).get('+16045550613'), 3);
});

test('a website form does not lift a "never email" kept at delete; the person’s own signed yes does', async () => {
  for (const [name, tags, tick] of [['a tag', ['do-not-contact'], false], ['the tick', [], true]]) {
    const email = mail(`form${tick ? 'tick' : 'tag'}`);
    const phone = tick ? '604-555-0621' : '604-555-0622';
    const p = await mgr.createPerson(`Form ${tick ? 'Tick' : 'Tag'}`, { email, phone, tags });
    await delOne(p, { tick });
    const who = { workspaceId: ws, email, phone, tags: [] };
    assert.equal(await whyNot(db, 'email', 'list', who), 'blocked', name);
    // Anyone can type an address into a public form: held, as a live do-not tag is.
    const out = await db.transaction((tx) => consentFromForm(tx, ws, form({ email, phone, wantsEmail: true, wantsSms: true }), () => {}));
    assert.deepEqual(out, { email: 'held', sms: 'held' }, name);
    assert.equal(await whyNot(db, 'email', 'list', who), 'blocked', `${name}: still blocked after the form`);
    assert.equal(await whyNot(db, 'text', 'list', who), 'blocked', `${name}: text still blocked after the form`);
    assert.equal(await count('subscriptions', 'workspace_id = $1 and email = $2', [ws, email]), 0, `${name}: not put on the newsletter`);
    // Their own choice from their signed link: lifted.
    await db.transaction((tx) => emailOn(tx, ws, { personId: null, name: 'x', email, source: 'preferences', wording: 'yes' }, () => {}));
    assert.equal(await whyNot(db, 'email', 'list', who), null, `${name}: lifted by their own yes`);
    assert.equal(await whyNot(db, 'text', 'list', who), 'blocked', `${name}: a yes to email lifts nothing else`);
  }
});

test('START lifts a text block and leaves a call block standing', async () => {
  const p = await mgr.createPerson('Start Both', { phone: '604-555-0625', tags: ['do-not-contact'] });
  await delOne(p);
  const who = { workspaceId: ws, phone: '604-555-0625', tags: [] };
  assert.equal(await whyNot(db, 'text', 'list', who), 'blocked');
  assert.equal(await whyNot(db, 'call', 'bank', who), 'blocked');
  await db.transaction((tx) => applyOptOut(tx, () => {}, ws, '+16045550625', { out: false, keyword: 'START' }));
  assert.equal(await whyNot(db, 'text', 'list', who), null);
  assert.equal(await whyNot(db, 'call', 'bank', who), 'blocked', 'nothing lifts a call block');
});

test('a block that held for one sender is widened by a later "no", and the sheet says what each holds', async () => {
  const email = mail('narrow'); const phone = '604-555-0631';
  const a = await mgr.createPerson('Narrow One', { email, phone });
  await db.query("insert into consent_events (id, workspace_id, person_id, channel, granted, source) values ($1, $2, $3, 'sms', false, 'test')", [randomUUID(), ws, a.id]);
  await db.query("insert into media_contacts (workspace_id, person_id, left_at, left_how) values ($1, $2, now(), 'link')", [ws, a.id]);
  const first = await delOne(a);
  // Held for press releases and a ladder's texts only: said as that, never as "never contact".
  assert.deepEqual(first.pre.kept, { block_press: 1, block_ladder: 1 });
  const who = { workspaceId: ws, email, phone, tags: [] };
  assert.equal(await whyNot(db, 'email', 'press', who), 'blocked');
  assert.equal(await whyNot(db, 'email', 'list', who), null);
  assert.equal(await whyNot(db, 'text', 'ladder', who), 'blocked');
  assert.equal(await whyNot(db, 'text', 'list', who), null);
  // The same address and number come back and are deleted with the tick.
  const b = await mgr.createPerson('Narrow Two', { email, phone });
  const second = await delOne(b, { tick: true });
  assert.deepEqual(second.pre.kept, { block_email: 1, block_text: 1, block_call: 1 });
  assert.equal(second.done.blocks, 3, 'two widened, one new');
  assert.deepEqual((await rowsOf('contact_blocks', 'workspace_id = $1 and erase_id = $2 order by channel', [ws, second.done.erase_id])).map((r) => [r.channel, r.reason]),
    [['call', 'asked'], ['email', 'asked'], ['text', 'asked']]);
  for (const [ch, sender] of [['email', 'list'], ['email', 'press'], ['text', 'list'], ['text', 'ladder'], ['call', 'bank']]) {
    assert.equal(await whyNot(db, ch, sender, who), 'blocked', `${ch} ${sender}`);
  }
  // A wide block is never narrowed again.
  const c = await mgr.createPerson('Narrow Three', { email });
  await db.query("insert into media_contacts (workspace_id, person_id, left_at, left_how) values ($1, $2, now(), 'link')", [ws, c.id]);
  await delOne(c);
  assert.equal(await whyNot(db, 'email', 'list', who), 'blocked');

  // Two people with one address in one go, the narrow "no" on the one read first.
  const shared = mail('narrowpair');
  const x = await mgr.createPerson('Aaa Pair', { email: shared });
  const y = await mgr.createPerson('Bbb Pair', { email: shared, tags: ['do-not-email'] });
  await db.query("insert into media_contacts (workspace_id, person_id, left_at, left_how) values ($1, $2, now(), 'link')", [ws, x.id]);
  const ids = [x.id, y.id];
  // (A media list entry is the campaign's own record: its own tick.)
  const pre = ok(await mgr.post('/api/people/delete/preview', { ids, with_records: true }));
  assert.equal(pre.people, 2);
  assert.deepEqual(pre.kept, { block_email: 1 });
  ok(await mgr.action('person.delete', { ids, token: pre.token, typed: '2', password: PASSWORD, with_records: true }));
  assert.equal(await whyNot(db, 'email', 'list', { workspaceId: ws, email: shared, tags: [] }), 'blocked');
});

test('a form’s yes to texts lifts an earlier no to texts on a form, as it does for a record on file', async () => {
  const phone = '604-555-0635';
  const p = await mgr.createPerson('Ladder No', { phone });
  await db.query("insert into consent_events (id, workspace_id, person_id, channel, granted, source) values ($1, $2, $3, 'sms', false, 'test')", [randomUUID(), ws, p.id]);
  await delOne(p);
  const who = { workspaceId: ws, phone, tags: [] };
  assert.equal(await whyNot(db, 'text', 'ladder', who), 'blocked');
  const out = await db.transaction((tx) => consentFromForm(tx, ws, form({ phone, wantsSms: true }), () => {}));
  assert.equal(out.sms, 'yes');
  assert.notEqual(await whyNot(db, 'text', 'ladder', who), 'blocked');
});

test('someone who shares the address and the number is untouched: their History, their sends, their results', async () => {
  const seed = await rowMaker(db, { ws, user: mgrId });
  const shared = mail('household'); const phone = '604-555-0641';
  const a = await mgr.createPerson('Alex Household', { email: shared, phone });
  const b = await mgr.createPerson('Blair Household', { email: shared, phone });
  ok(await mgr.action('gift.log', { person_id: b.id, amount_cents: 2500, date: '2026-03-01', method: 'cheque' }));
  ok(await mgr.action('contact.log', { person_id: b.id, channel: 'door', outcome: 'contacted', note: 'Blair note' }));
  await seed.make('gmail_sends', { person_id: b.id, to_email: shared }, { person: b.id });
  await seed.make('blast_recipients', { person_id: b.id, email: shared, phone }, { person: b.id });
  await seed.make('callhub_results', { person_id: b.id, phone: '+16045550641' }, { person: b.id });
  // Rows that name nobody and carry the shared address: not the deleted person's alone.
  await seed.make('blast_recipients', { person_id: null, email: shared, phone: null });
  await db.query("insert into subscriptions (id, workspace_id, email, name, status) values ($1, $2, $3, 'Blair Household', 'subscribed')", [randomUUID(), ws, shared]);
  const entriesB = async () => (await rowsOf('events', 'workspace_id = $1 and entity_id = $2 order by seq', [ws, b.id])).map((e) => [Number(e.seq), e.erased_at, JSON.stringify(e.payload)]);
  const before0 = await entriesB();
  const { pre } = await delOne(a);
  assert.deepEqual(pre.removed.map((r) => r.key), [], `nothing of Blair’s is counted as Alex’s: ${JSON.stringify(pre.removed)}`);
  assert.deepEqual(await entriesB(), before0, 'Blair’s own entries in History are as they were');
  for (const t of ['gmail_sends', 'blast_recipients', 'callhub_results']) assert.equal(await count(t, 'person_id = $1', [b.id]), 1, t);
  assert.equal(await count('blast_recipients', 'workspace_id = $1 and person_id is null and email = $2', [ws, shared]), 1);
  assert.deepEqual((await rowsOf('subscriptions', 'workspace_id = $1 and email = $2', [ws, shared])).map((s) => [s.name, s.status]), [['Blair Household', 'subscribed']]);
  assert.equal(await count('persons', 'id = $1', [a.id]), 0);
  assert.equal((await verifyChain(db, ws)).ok, true);
  assert.equal(ok(await mgr.get(`/api/persons/${b.id}`)).person.name, 'Blair Household');
});

test('an address and a number the person used earlier go too; rows that carry only their address or number go', async () => {
  const first = mail('first'); const second = mail('second');
  const p = await mgr.createPerson('Moved Example', { email: first, phone: '604-555-0651' });
  await db.query("insert into subscriptions (id, workspace_id, email, name, status) values ($1, $2, $3, 'Moved Example', 'subscribed')", [randomUUID(), ws, first]);
  ok(await mgr.action('person.update', { id: p.id, email: second, phone: '604-555-0652' }));
  // Rows that name no person: a no from the intake door, a call from the app, a send.
  await db.query("insert into consent_events (id, workspace_id, person_id, channel, granted, source, address) values ($1, $2, null, 'email', false, 'intake', $3)", [randomUUID(), ws, second]);
  await db.query("insert into consent_events (id, workspace_id, person_id, channel, granted, source, address) values ($1, $2, null, 'sms', false, 'intake', '+16045550652')", [randomUUID(), ws]);
  await db.query(
    "insert into texting_calls (id, workspace_id, person_id, user_id, to_phone, caller_phone, token_hash, token_expires_at, status) values ($1, $2, null, $3, '+16045550651', '+16045550000', $4, now(), 'ended')",
    [randomUUID(), ws, mgrId, randomUUID()],
  );
  // Someone else's number: a call to it that names nobody stays.
  await mgr.createPerson('Other Line', { phone: '604-555-0659' });
  await db.query(
    "insert into texting_calls (id, workspace_id, person_id, user_id, to_phone, caller_phone, token_hash, token_expires_at, status) values ($1, $2, null, $3, '+16045550659', '+16045550000', $4, now(), 'ended')",
    [randomUUID(), ws, mgrId, randomUUID()],
  );
  await delOne(p);
  assert.equal(await count('subscriptions', 'workspace_id = $1 and email = any($2::text[])', [ws, [first, second]]), 0, 'the newsletter row under the earlier address');
  assert.equal(await count('consent_events', "workspace_id = $1 and address = any($2::text[])", [ws, [second, '+16045550652']]), 0);
  assert.equal(await count('texting_calls', "workspace_id = $1 and to_phone = '+16045550651'", [ws]), 0);
  assert.equal(await count('texting_calls', "workspace_id = $1 and to_phone = '+16045550659'", [ws]), 1);
  // The no to texts that named only the number still holds for a ladder.
  assert.equal(await whyNot(db, 'text', 'ladder', { workspaceId: ws, phone: '604-555-0652', tags: [] }), 'blocked');
  const exp = JSON.stringify(ok(await mgr.get('/api/export')));
  for (const gone of ['Moved Example', first, second, '5550651', '5550652']) assert.ok(!exp.includes(gone), `the export still says ${gone}`);
});

test('History of a row that was removed before the delete is blanked with the rest', async () => {
  const p = await mgr.createPerson('Hist Harper', { email: mail('hist'), address: '12 Zqx Lane' });
  const keep = await mgr.createPerson('Kept Kim', { address: '14 Zqx Lane' });
  const s = ok(await mgr.action('sign.place', { person_id: p.id, kind: 'lawn', status: 'requested' }), 'sign.place').sign;
  ok(await mgr.action('sign.update', { id: s.id, note: 'Ask for Hist Harper at the zqxgate' }));
  ok(await mgr.action('sign.cancel', { id: s.id }));
  const ks = ok(await mgr.action('sign.place', { person_id: keep.id, kind: 'lawn', status: 'requested' })).sign;
  ok(await mgr.action('sign.update', { id: ks.id, note: 'Kept Kim says by the keptgate' }));
  await delOne(p);
  const left = (await rowsOf('events', "workspace_id = $1 and (payload::text ilike '%zqxgate%' or payload::text ilike '%Hist Harper%')", [ws])).map((e) => `${e.seq} ${e.action}`);
  assert.deepEqual(left, [], 'entries that still hold their details');
  const exp = JSON.stringify(ok(await mgr.get('/api/export')));
  assert.ok(!exp.includes('Hist Harper') && !exp.includes('zqxgate'));
  assert.ok(exp.includes('keptgate'), 'another person’s sign keeps its History');
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('many at once: anything the campaign did itself needs its own tick, whatever kind it is', async () => {
  const seed = await rowMaker(db, { ws, user: mgrId });
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, rows: [
    { name: 'Imp Quiet', email: mail('impquiet') }, { name: 'Imp Vol', email: mail('impvol') },
    { name: 'Imp Sign', email: mail('impsign') }, { name: 'Imp Note', email: mail('impnote') },
  ] }));
  const id = async (name) => (await rowsOf('persons', 'workspace_id = $1 and name = $2', [ws, name]))[0].id;
  const [quiet, volunteer, sign, note] = [await id('Imp Quiet'), await id('Imp Vol'), await id('Imp Sign'), await id('Imp Note')];
  await db.query("insert into volunteer_roles (id, workspace_id, person_id, role) values ($1, $2, $3, 'driver')", [randomUUID(), ws, volunteer]);
  await seed.make('letters', { person_id: volunteer }, { person: volunteer });
  ok(await mgr.action('sign.place', { person_id: sign, kind: 'lawn', status: 'requested', address: '1 Probe St' }));
  ok(await mgr.action('person.update', { id: note, notes: 'Called the office twice, wants a ride' }));
  const pre = ok(await preview(`import=${batch}`));
  assert.equal(pre.people, 1, 'only the person the campaign has nothing of its own about');
  assert.equal(pre.active, 3);
  assert.equal(pre.left_out.records, 3);
  assert.deepEqual(pre.active_kinds, { 'volunteer roles': 1, 'letters and op-eds': 1, signs: 1, 'changes made by hand': 1 });
  ok(await mgr.action('person.delete', { import: batch, token: pre.token, typed: '1', password: PASSWORD }));
  assert.deepEqual((await rowsOf('persons', 'id = any($1::uuid[])', [[quiet, volunteer, sign, note]])).map((p) => p.name).sort(), ['Imp Note', 'Imp Sign', 'Imp Vol']);
});

test('a write that names several people goes on without the deleted ones; one about a deleted person alone is 410', async () => {
  const alive = await mgr.createPerson('Bulk Alive', {});
  const gone = await mgr.createPerson('Bulk Gone', {});
  await delOne(gone);
  const res = await app.request('/api/actions/list.create', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: mgr.cookie },
    body: JSON.stringify({ name: 'Bulk', kind: 'people', person_ids: [alive.id, gone.id] }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-deleted-left-out'), '1');
  const made = await res.json();
  assert.deepEqual((await rowsOf('list_members', 'list_id = $1', [made.list?.id || made.id])).map((r) => r.person_id), [alive.id]);
  // Every person it named is gone: nothing to do.
  assert.equal((await mgr.action('list.create', { name: 'Bulk gone', kind: 'people', person_ids: [gone.id] })).status, 410);
  // The write's own subject: 410, as before.
  assert.equal((await mgr.action('contact.log', { person_id: gone.id, channel: 'door', outcome: 'no_answer' })).status, 410);
  assert.equal((await mgr.action('person.update', { id: gone.id, tags: ['x'] })).status, 410);
});

test('a STOP that tagged the person: the kept row no longer names them', async () => {
  const p = await mgr.createPerson('Stop Sal', { phone: '604-555-0661' });
  const q = await mgr.createPerson('Stop Sue', { phone: '604-555-0661' });
  await db.transaction((tx) => applyOptOut(tx, () => {}, ws, '+16045550661', { out: true, keyword: 'STOP' }));
  assert.deepEqual((await rowsOf('texting_optouts', "workspace_id = $1 and phone = '+16045550661'", [ws]))[0].tagged.sort(), [p.id, q.id].sort());
  await delOne(p);
  const row = (await rowsOf('texting_optouts', "workspace_id = $1 and phone = '+16045550661'", [ws]))[0];
  assert.equal(row.opted_out, true);
  assert.deepEqual(row.tagged, [q.id]);
});

test('an import’s id is its maker’s own, for an hour: nobody else adds people to it', async () => {
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Mgr Row', email: mail('mgrrow') }] }));
  const s = ok(await staff.post('/api/data/import', { batch, rows: [{ name: 'Staff Row', email: mail('staffrow') }] }));
  assert.notEqual(s.import_id, batch);
  assert.equal(ok(await preview(`import=${batch}`)).people, 1);
  assert.equal(await count('import_people', 'import_id = $1', [s.import_id]), 1, 'the other import is on record as its own');
  // The same manager, a later part of the same file: the same import.
  assert.equal(ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Mgr Row Two', email: mail('mgrrow2') }] })).import_id, batch);
  // Long after: a new import.
  await db.query("update imports set started_at = now() - interval '2 hours' where id = $1", [batch]);
  assert.notEqual(ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Mgr Row Late', email: mail('mgrrowlate') }] })).import_id, batch);
  assert.equal(ok(await preview(`import=${batch}`)).people, 2);
});

test('a preview older than fifteen minutes is refused, and says so', async () => {
  const p = await mgr.createPerson('Slow Example', {});
  const pre = ok(await preview(`person=${p.id}`));
  const real = Date.now;
  Date.now = () => real() + 16 * 60000;
  let late;
  try { late = await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name }); } finally { Date.now = real; }
  assert.equal(late.status, 409);
  assert.match(late.json.error, /took a while/);
  assert.equal(await count('persons', 'id = $1', [p.id]), 1);
  ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name }));
});
