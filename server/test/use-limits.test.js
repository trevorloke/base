// A list's use limits travel with its import and with every person it
// brought in (ext/uselimits, routes/data.js).
//
//   · the limits said with a file's first part are kept, and no later part
//     changes them
//   · each person the file created or added to carries them; someone the
//     file never touched carries none
//   · limits that do not read refuse the part: none are dropped in silence
//   · a list past its day is past due, and the count says so until the
//     people it brought in are gone
//   · a manager says, changes or clears the limits of an import on record;
//     staff do not, and neither does another campaign
//   · a volunteer reads none of it
//   · History still verifies
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, Client, own, runTag } from './helpers.js';
import { verifyChain } from '../lib/events.js';

let db, mgr, ws, staff, vol, other;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const mail = (n) => `${n}+${runTag}@example.org`;
const idOf = async (email) => (await db.query('select id from persons where workspace_id = $1 and email = $2', [ws, email])).rows[0].id;
const join = async (role, name) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`use-${name}@example.org`), role }));
  const c = new Client();
  ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
  return c;
};
const USE = { kind: 'voters_list', limit: 'Only for the 2026 general local election', until: '2099-11-30' };

before(async () => {
  db = await freshDb();
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: `Use ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  staff = await join('staff', 'sam');
  vol = await join('volunteer', 'val');
  other = new Client();
  await other.signup({ workspaceName: `Use next door ${runTag}`, jurisdiction: 'bc-municipal' });
});

test('limits said with the first part are kept, and every person the file touched carries them', async () => {
  ok(await mgr.post('/api/data/import', { rows: [{ name: 'Already Here', email: mail('here') }, { name: 'Never Listed', email: mail('never') }] }));
  const batch = randomUUID();
  ok(await mgr.post('/api/data/import', {
    batch, file_name: 'Voters list.csv', use: USE,
    rows: [{ name: 'Listed One', email: mail('l1') }, { name: 'Already Here', email: mail('here'), phone: '604-555-0142' }],
  }));
  // A later part saying other limits changes nothing.
  ok(await mgr.post('/api/data/import', {
    batch, use: { kind: 'other', limit: 'Anything at all', until: '2100-01-01' },
    rows: [{ name: 'Listed Two', email: mail('l2') }],
  }));
  const row = (await db.query('select use_kind, use_limit, use_until::text from imports where id = $1', [batch])).rows[0];
  assert.deepEqual(row, { use_kind: 'voters_list', use_limit: USE.limit, use_until: '2099-11-30' });

  for (const [who, what] of [['l1', 'created'], ['l2', 'created'], ['here', 'filled']]) {
    const s = ok(await staff.get(`/api/persons/${await idOf(mail(who))}/sources`)).sources;
    const mine = s.find((x) => x.id === batch);
    assert.ok(mine, `${who} names the list`);
    assert.deepEqual(
      { what: mine.what, file_name: mine.file_name, use_kind: mine.use_kind, use_limit: mine.use_limit, use_until: mine.use_until, past_due: mine.past_due },
      { what, file_name: 'Voters list.csv', use_kind: 'voters_list', use_limit: USE.limit, use_until: '2099-11-30', past_due: false },
    );
  }
  const never = ok(await staff.get(`/api/persons/${await idOf(mail('never'))}/sources`)).sources;
  assert.equal(never.some((x) => x.id === batch), false);
  assert.ok(never.every((x) => x.use_kind === null), 'an import with no limits says none');

  const list = ok(await staff.get('/api/imports/use-limits'));
  assert.equal(list.imports.length, 1);
  assert.deepEqual([list.imports[0].id, list.imports[0].still, list.imports[0].still_filled, list.past_due], [batch, 2, 1, 0]);
});

test('limits that do not read refuse the part, and nothing comes in', async () => {
  const bad = [
    { kind: 'voters_list', limit: '   ' },
    { kind: 'voters_list' },
    { kind: 'anything', limit: 'x' },
    { kind: 'other', limit: 'x'.repeat(301) },
    { kind: 'other', limit: 'x', until: '2027-02-30' },
    { kind: 'other', limit: 'x', until: 'next year' },
  ];
  for (const [i, use] of bad.entries()) {
    const r = await mgr.post('/api/data/import', { use, rows: [{ name: `Refused ${i}`, email: mail(`refused${i}`) }] });
    assert.equal(r.status, 400, JSON.stringify(use));
  }
  const n = (await db.query(`select count(*)::int as n from persons where workspace_id = $1 and email like 'refused%'`, [ws])).rows[0].n;
  assert.equal(n, 0);
  // No day is fine: some terms name none.
  const r = ok(await mgr.post('/api/data/import', { use: { kind: 'other', limit: 'Members only' }, rows: [{ name: 'No Day', email: mail('noday') }] }));
  const s = ok(await mgr.get(`/api/persons/${await idOf(mail('noday'))}/sources`)).sources.find((x) => x.id === r.import_id);
  assert.deepEqual([s.use_until, s.past_due], [null, false]);
});

test('a list past its day is past due until the people it brought in are gone', async () => {
  const r = ok(await mgr.post('/api/data/import', {
    file_name: 'Old list.csv', use: { kind: 'voters_list', limit: 'Only for the 2022 election', until: '2023-01-31' },
    rows: [{ name: 'Old One', email: mail('old1') }],
  }));
  let list = ok(await mgr.get('/api/imports/use-limits'));
  assert.equal(list.past_due, 1);
  assert.equal(list.imports[0].id, r.import_id, 'the earliest day comes first');
  assert.equal(list.imports[0].past_due, true);
  const person = await idOf(mail('old1'));
  assert.equal(ok(await mgr.get(`/api/persons/${person}/sources`)).sources[0].past_due, true);
  // Gone from the file: the list is still on record, but nothing is owed.
  await db.query('update persons set deleted_at = now() where id = $1', [person]);
  list = ok(await mgr.get('/api/imports/use-limits'));
  assert.equal(list.past_due, 0);
  assert.equal(list.imports.find((i) => i.id === r.import_id).still, 0);
  assert.equal((await mgr.get(`/api/persons/${person}/sources`)).status, 404);
});

test('a manager says, changes or clears the limits of an import on record; no one else does', async () => {
  const r = ok(await mgr.post('/api/data/import', { file_name: 'Before.csv', rows: [{ name: 'Before One', email: mail('before1') }] }));
  const id = r.import_id;
  assert.equal((await staff.action('import.useLimit', { id, use: USE })).status, 403);
  assert.equal((await other.action('import.useLimit', { id, use: USE })).status, 404);
  assert.equal((await mgr.action('import.useLimit', { id, use: { kind: 'other', limit: '' } })).status, 400);
  ok(await mgr.action('import.useLimit', { id, use: { ...USE, until: '2098-01-01' } }));
  const person = await idOf(mail('before1'));
  let s = ok(await mgr.get(`/api/persons/${person}/sources`)).sources[0];
  assert.deepEqual([s.use_kind, s.use_limit, s.use_until], ['voters_list', USE.limit, '2098-01-01']);
  ok(await mgr.action('import.useLimit', { id, use: null }));
  s = ok(await mgr.get(`/api/persons/${person}/sources`)).sources[0];
  assert.deepEqual([s.use_kind, s.use_limit, s.use_until], [null, null, null]);
  assert.equal(ok(await mgr.get('/api/imports/use-limits')).imports.some((i) => i.id === id), false);
});

test('a volunteer reads none of it, another campaign finds no one, and History verifies', async () => {
  const person = await idOf(mail('l1'));
  assert.equal((await vol.get(`/api/persons/${person}/sources`)).status, 403);
  assert.equal((await vol.get('/api/imports/use-limits')).status, 403);
  assert.equal((await other.get(`/api/persons/${person}/sources`)).status, 404);
  assert.equal(ok(await other.get('/api/imports/use-limits')).imports.length, 0);
  assert.equal((await mgr.get('/api/persons/not-an-id/sources')).status, 404);
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
});
