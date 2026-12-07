// An import remembers its file (routes/data.js, ext/deletepeople imports).
//
//   · the file's name, the tag used and the mapped fields are kept with the
//     import, from the first part of the file, and no later part changes them
//   · an id sent by someone else, or by another campaign, starts an import
//     of its own and changes nothing on the first
//   · whether any row carried a voter number is worked out from the rows
//   · a check (dry run) keeps nothing
//   · each person entry in History says which import it was, and the records
//     still verify
//   · a merge moves "who an import made" to the record that is kept
//   · the guard for deleting people, the backup and Data's list of imports
//   · a file's name is cut to 200 characters, with control characters removed
//   · a tab opened before this sends none of it, and is not refused
//   · nothing said about the file can cost the import: words that are not a
//     field's key are left out of the mapped fields, half a character and a
//     character a column cannot hold are dropped, a very long name is cut
//   · a mark a feature's own column puts on a person (Voted) names the
//     import too
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, Client, own, runTag } from './helpers.js';
import { verifyChain } from '../lib/events.js';
import { unregistered, TABLES } from '../ext/deletepeople/registry.js';

let db, mgr, ws, staff, other, otherWs;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const mail = (n) => `${n}+${runTag}@example.org`;
const importRow = async (id) => (await db.query('select * from imports where id = $1', [id])).rows[0];
const jsonOf = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const kept = (row) => ({ file_name: row.file_name, tag: row.tag, mapped: jsonOf(row.mapped), voter_numbers: row.voter_numbers });

before(async () => {
  db = await freshDb();
  mgr = new Client();
  const up = (await mgr.signup({ workspaceName: `Source ${runTag}`, jurisdiction: 'bc-municipal' })).json;
  ws = up.workspace.id;
  const inv = ok(await mgr.action('member.invite', { email: own('source-staff@example.org'), role: 'staff' }));
  staff = new Client();
  ok(await staff.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'join-pass-123' }));
  other = new Client();
  otherWs = (await other.signup({ workspaceName: `Source next door ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
});

test('the file’s name, its tag and its mapped fields are kept once, from the first part of the file', async () => {
  const batch = randomUUID();
  const one = ok(await mgr.post('/api/data/import', {
    batch, tag: 'spring-list', file_name: 'Spring list.csv', mapped: ['name', 'email', 'email', 'tags'],
    rows: [{ name: 'Part One A', email: mail('p1a') }, { name: 'Part One B', email: mail('p1b') }],
  }));
  assert.equal(one.import_id, batch);
  assert.deepEqual(kept(await importRow(batch)), { file_name: 'Spring list.csv', tag: 'spring-list', mapped: ['name', 'email', 'tags'], voter_numbers: false });
  // A later part of the same file, saying something else: the counts add up, the facts stay.
  const two = ok(await mgr.post('/api/data/import', {
    batch, tag: 'another-tag', file_name: 'Another name.csv', mapped: ['name', 'phone'],
    rows: [{ name: 'Part Two A', email: mail('p2a') }],
  }));
  assert.equal(two.import_id, batch);
  const row = await importRow(batch);
  assert.deepEqual(kept(row), { file_name: 'Spring list.csv', tag: 'spring-list', mapped: ['name', 'email', 'tags'], voter_numbers: false });
  assert.deepEqual([row.rows, row.created], [3, 3]);
  // A later part that says nothing leaves them as they are too.
  ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Part Three A', email: mail('p3a') }] }));
  assert.deepEqual(kept(await importRow(batch)), { file_name: 'Spring list.csv', tag: 'spring-list', mapped: ['name', 'email', 'tags'], voter_numbers: false });
});

test('an id sent by someone else, or by another campaign, changes nothing on the import it names', async () => {
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, file_name: 'Mine.csv', tag: 'mine', mapped: ['name', 'email'], rows: [{ name: 'Mine One', email: mail('mine1') }] }));
  const before = await importRow(batch);
  // A colleague in the same campaign.
  const s = ok(await staff.post('/api/data/import', { batch, file_name: 'Theirs.csv', tag: 'theirs', mapped: ['name'], rows: [{ name: 'Theirs One', email: mail('theirs1'), voter_number: 'V-900' }] }));
  assert.notEqual(s.import_id, batch);
  assert.deepEqual(kept(await importRow(s.import_id)), { file_name: 'Theirs.csv', tag: 'theirs', mapped: ['name'], voter_numbers: true });
  // The campaign next door.
  const o = ok(await other.post('/api/data/import', { batch, file_name: 'Next door.csv', tag: 'next-door', mapped: ['name'], rows: [{ name: 'Next Door One', email: mail('nd1'), voter_number: 'V-901' }] }));
  assert.notEqual(o.import_id, batch);
  assert.equal((await importRow(o.import_id)).workspace_id, otherWs);
  // Long after: the same manager's part starts a new import, and the old one stays as it was.
  await db.query("update imports set started_at = now() - interval '2 hours' where id = $1", [batch]);
  const late = ok(await mgr.post('/api/data/import', { batch, file_name: 'Late.csv', rows: [{ name: 'Mine Late', email: mail('minelate'), voter_number: 'V-902' }] }));
  assert.notEqual(late.import_id, batch);
  const after = await importRow(batch);
  assert.deepEqual(kept(after), { file_name: 'Mine.csv', tag: 'mine', mapped: ['name', 'email'], voter_numbers: false });
  assert.deepEqual([after.rows, after.created, after.filled, after.workspace_id, after.by_user], [before.rows, before.created, before.filled, ws, before.by_user]);
});

test('voter numbers: yes only when a row carried one, from whichever part', async () => {
  const none = ok(await mgr.post('/api/data/import', { file_name: 'No numbers.csv', mapped: ['name', 'email', 'voter_number'], rows: [{ name: 'No Number', email: mail('nonum'), voter_number: '  ' }] }));
  assert.equal((await importRow(none.import_id)).voter_numbers, false, 'a mapped column with no number in it is not a number');
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, file_name: 'Some numbers.csv', rows: [{ name: 'Number Later A', email: mail('numa') }] }));
  assert.equal((await importRow(batch)).voter_numbers, false);
  ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Number Later B', email: mail('numb'), voter_number: 'V-100' }] }));
  assert.equal((await importRow(batch)).voter_numbers, true);
  ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'Number Later C', email: mail('numc') }] }));
  assert.equal((await importRow(batch)).voter_numbers, true, 'a later part without one does not take it back');
  // A row the import refuses brought nothing in, its number included.
  const bad = ok(await mgr.post('/api/data/import', { rows: [{ email: mail('noname'), voter_number: 'V-101' }, { name: 'Good Row', email: mail('goodrow') }] }));
  assert.equal(bad.invalid.length, 1);
  assert.equal((await importRow(bad.import_id)).voter_numbers, false);
});

test('a tab opened before this sends no file facts: nothing is refused, and they stay unknown', async () => {
  const r = ok(await mgr.post('/api/data/import', { rows: [{ name: 'Old Tab', email: mail('oldtab'), voter_number: 'V-200' }] }));
  assert.deepEqual(kept(await importRow(r.import_id)), { file_name: null, tag: null, mapped: null, voter_numbers: true });
  // Facts of the wrong shape are left out, never a reason to refuse the file.
  const odd = ok(await mgr.post('/api/data/import', { file_name: 42, mapped: 'name', rows: [{ name: 'Odd Facts', email: mail('oddfacts') }] }));
  assert.deepEqual(kept(await importRow(odd.import_id)), { file_name: null, tag: null, mapped: null, voter_numbers: false });
  const mixed = ok(await mgr.post('/api/data/import', { file_name: '   ', mapped: ['name', 7, null, ' email ', '', 'x'.repeat(81), { a: 1 }], rows: [{ name: 'Mixed Facts', email: mail('mixedfacts') }] }));
  assert.deepEqual(kept(await importRow(mixed.import_id)), { file_name: null, tag: null, mapped: ['name', 'email'], voter_numbers: false });
});

test('a check (dry run) keeps nothing', async () => {
  const n = async () => Number((await db.query('select count(*)::int as n from imports where workspace_id = $1', [ws])).rows[0].n);
  const was = await n();
  const batch = randomUUID();
  const r = ok(await mgr.post('/api/data/import', { batch, dryRun: true, file_name: 'Checked only.csv', tag: 'checked', mapped: ['name'], rows: [{ name: 'Checked Only', email: mail('checked'), voter_number: 'V-300' }] }));
  assert.equal(r.dryRun, true);
  assert.equal(r.import_id, undefined);
  assert.equal(await n(), was);
  assert.equal(await importRow(batch), undefined);
  assert.equal(Number((await db.query("select count(*)::int as n from imports where file_name = 'Checked only.csv'")).rows[0].n), 0);
});

test('History: each person entry of an import says which import, and the records still verify', async () => {
  const onFile = await mgr.createPerson('History Here', { email: mail('histhere') });
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, file_name: 'History.csv', rows: [
    { name: 'History Here', email: mail('histhere'), phone: '604-555-0171' },
    { name: 'History New', email: mail('histnew'), roles: ['doorknocking'] },
  ] }));
  ok(await mgr.post('/api/data/import', { batch, rows: [{ name: 'History Newer', email: mail('histnewer') }] }));
  const made = (await db.query("select id, name from persons where workspace_id = $1 and email = any($2::text[])", [ws, [mail('histnew'), mail('histnewer')]])).rows;
  assert.equal(made.length, 2);
  const evs = (await db.query(
    "select entity_type, entity_id, op, payload from events where workspace_id = $1 and action = 'import.persons' and entity_id = any($2::uuid[]) order by seq",
    [ws, [onFile.id, ...made.map((p) => p.id)]],
  )).rows.map((e) => ({ ...e, payload: jsonOf(e.payload) }));
  assert.deepEqual(evs.map((e) => [e.entity_type, e.op]).sort(), [['person', 'create'], ['person', 'create'], ['person', 'update']]);
  for (const e of evs) {
    assert.equal(e.payload.import_id, batch, `${e.op} ${e.entity_id}`);
    assert.equal(e.payload.source, 'import');
  }
  // Only a person's own entries: the role the file gave says it came from an import, as before.
  const role = (await db.query("select payload from events where workspace_id = $1 and action = 'import.persons' and entity_type = 'volunteer_role' order by seq desc limit 1", [ws])).rows[0];
  assert.deepEqual(Object.keys(jsonOf(role.payload)).sort(), ['id', 'person_id', 'role', 'source']);
  // Who the import made and who it added to is on record as before.
  const who = (await db.query('select person_id, what from import_people where import_id = $1', [batch])).rows;
  assert.deepEqual(who.map((w) => w.what).sort(), ['created', 'created', 'filled']);
  assert.equal(who.find((w) => w.person_id === onFile.id).what, 'filled');
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal(ok(await mgr.get('/api/audit/verify')).ok, true);
});

test('a merge moves who an import made to the record that is kept', async () => {
  const r = ok(await mgr.post('/api/data/import', { file_name: 'Merge.csv', rows: [{ name: 'Merge From List', email: mail('mergelist'), address: '12 Example St' }] }));
  const made = (await db.query('select person_id, what from import_people where import_id = $1', [r.import_id])).rows;
  assert.equal(made.length, 1);
  const keep = await mgr.createPerson('Merge Kept', { phone: '604-555-0172' });
  ok(await mgr.action('person.merge', { keep: keep.id, drop: made[0].person_id }));
  const now = (await db.query('select person_id, what from import_people where import_id = $1', [r.import_id])).rows;
  assert.deepEqual(now, [{ person_id: keep.id, what: 'created' }], 'the kept record takes the list record’s place on the import');
  // Both already on the same import: one row for the kept record, never two.
  const both = ok(await mgr.post('/api/data/import', { rows: [{ name: 'Both A', email: mail('botha') }, { name: 'Both B', email: mail('bothb') }] }));
  const pair = (await db.query('select person_id from import_people where import_id = $1 order by person_id', [both.import_id])).rows.map((x) => x.person_id);
  assert.equal(pair.length, 2);
  ok(await mgr.action('person.merge', { keep: pair[0], drop: pair[1] }));
  assert.deepEqual((await db.query('select person_id from import_people where import_id = $1', [both.import_id])).rows.map((x) => x.person_id), [pair[0]]);
});

test('the guard for deleting people has a rule for the file’s name, and the backup carries the import as kept', async () => {
  assert.deepEqual(await unregistered(db), [], 'give each of these a rule in server/ext/deletepeople/registry.js');
  assert.ok(TABLES.imports.cols.includes('file_name'));
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, file_name: 'Backup.csv', tag: 'backup', mapped: ['name', 'voter_number'], rows: [{ name: 'Backup One', email: mail('backup1'), voter_number: 'V-400' }] }));
  const out = ok(await mgr.get('/api/export'));
  const row = out.imports.find((i) => i.id === batch);
  assert.deepEqual(kept(row), { file_name: 'Backup.csv', tag: 'backup', mapped: ['name', 'voter_number'], voter_numbers: true });
  assert.ok(out.import_people.some((x) => x.import_id === batch));
  const ev = out.events.find((e) => e.action === 'import.persons' && jsonOf(e.payload).import_id === batch);
  assert.ok(ev, 'the import’s entries in the backup name it');
  // The campaign next door reads none of it.
  assert.equal(ok(await other.get('/api/export')).imports.some((i) => i.id === batch), false);
});

test('Data’s list of imports gives the file’s name when it is known', async () => {
  ok(await mgr.action('workspace.deletePeople', { on: true }));
  const named = ok(await mgr.post('/api/data/import', { file_name: 'Listed.csv', rows: [{ name: 'Listed One', email: mail('listed1') }] }));
  const bare = ok(await mgr.post('/api/data/import', { rows: [{ name: 'Listed Two', email: mail('listed2') }] }));
  const list = ok(await mgr.get('/api/people/delete/imports')).imports;
  assert.equal(list.find((i) => i.id === named.import_id).file_name, 'Listed.csv');
  assert.equal(list.find((i) => i.id === bare.import_id).file_name, null);
  assert.equal((await staff.get('/api/people/delete/imports')).status, 403);
});

test('a file’s name is cut to 200 characters, with control characters removed', async () => {
  const long = ok(await mgr.post('/api/data/import', { file_name: `${'n'.repeat(450)}.csv`, rows: [{ name: 'Long Name', email: mail('longname') }] }));
  assert.equal((await importRow(long.import_id)).file_name, 'n'.repeat(200));
  const odd = ok(await mgr.post('/api/data/import', {
    file_name: ' \u0000Voters\u0007 List\r\n 2026\u009f‮.csv\t ', rows: [{ name: 'Odd Name', email: mail('oddname') }],
  }));
  assert.equal((await importRow(odd.import_id)).file_name, 'Voters List 2026.csv');
  // Counted in whole characters: a name is never cut through the middle of one.
  const wide = ok(await mgr.post('/api/data/import', { file_name: '🗳'.repeat(250), rows: [{ name: 'Wide Name', email: mail('widename') }] }));
  assert.equal((await importRow(wide.import_id)).file_name, '🗳'.repeat(200));
  // The tag kept is the tag the rows were given.
  const tagged = ok(await mgr.post('/api/data/import', { tag: '  door-list  ', rows: [{ name: 'Tagged One', email: mail('tagged1') }] }));
  assert.equal((await importRow(tagged.import_id)).tag, 'door-list');
  assert.deepEqual(jsonOf((await db.query('select tags from persons where workspace_id = $1 and email = $2', [ws, mail('tagged1')])).rows[0].tags), ['door-list']);
});

test('nothing said about the file can cost the import', async () => {
  // Mapped fields are fields' own keys: a sentence, a heading or half a character is left out, and the rows still come in.
  const half = String.fromCharCode(0xd83d);
  const odd = ok(await mgr.post('/api/data/import', {
    mapped: [half, `name${half}`, 'Jo Example, 12 Example St', 'voter_number', 'field:0b0e7a52-6d0c-4a8e-9d5a-3f1f6f0f2a11', 'as_written:list', 'x'.repeat(300), 'email\u0000'],
    rows: [{ name: 'Odd Mapped', email: mail('oddmapped') }],
  }), 'odd mapped fields');
  assert.equal(odd.created, 1);
  assert.deepEqual(kept(await importRow(odd.import_id)).mapped, ['voter_number', 'field:0b0e7a52-6d0c-4a8e-9d5a-3f1f6f0f2a11', 'as_written:list']);
  // Half a character in a name is dropped; the rest is kept.
  const name = ok(await mgr.post('/api/data/import', { file_name: `List${half} A.csv`, rows: [{ name: 'Half Name', email: mail('halfname') }] }), 'half a character');
  assert.equal((await importRow(name.import_id)).file_name, 'List A.csv');
  // A very long name: only its start is read, and it is cut as any other.
  const huge = ok(await mgr.post('/api/data/import', { file_name: `${'🗳'.repeat(150)}${'n'.repeat(2 * 1024 * 1024)}`, rows: [{ name: 'Huge Name', email: mail('hugename') }] }), 'a very long name');
  assert.equal((await importRow(huge.import_id)).file_name, `${'🗳'.repeat(150)}${'n'.repeat(50)}`);
  // A tag with a character a column cannot hold, on a part with no row to bring in: answered as before, not a fault.
  const nul = ok(await mgr.post('/api/data/import', { tag: 'door\u0000list', rows: [{ email: mail('nultag') }] }), 'a tag with an empty character');
  assert.equal(nul.created, 0);
  assert.equal(nul.invalid.length, 1);
  assert.equal((await importRow(nul.import_id)).tag, 'doorlist');
});

test('a mark a feature’s own column puts on a person names the import too', async () => {
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', { batch, file_name: 'Voted.csv', rows: [{ name: 'Voted From File', email: mail('votedfile'), voted: 'x' }] }));
  const p = (await db.query('select id, voted_at from persons where workspace_id = $1 and email = $2', [ws, mail('votedfile')])).rows[0];
  assert.ok(p.voted_at, 'the file’s Voted column marked them');
  const evs = (await db.query(
    "select entity_type, op, payload from events where workspace_id = $1 and action = 'import.persons' and entity_id = $2 order by seq", [ws, p.id],
  )).rows.map((e) => ({ ...e, payload: jsonOf(e.payload) }));
  assert.deepEqual(evs.map((e) => [e.op, e.payload.source, e.payload.import_id]), [['create', 'import', batch], ['update', 'file', batch]]);
  // The mark's own entry is not about the person's record, and is as it was.
  const mark = (await db.query("select payload from events where workspace_id = $1 and action = 'import.persons' and entity_type = 'voted_mark' order by seq desc limit 1", [ws])).rows[0];
  assert.equal('import_id' in jsonOf(mark.payload), false);
  // Who the import made is counted once, as before.
  assert.deepEqual((await db.query('select person_id, what from import_people where import_id = $1', [batch])).rows, [{ person_id: p.id, what: 'created' }]);
  assert.equal((await verifyChain(db, ws)).ok, true);
});
