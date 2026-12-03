// After a manager deletes a person, nothing about them can be found.
//
// One person carries a marker in every field and has a row in every table
// the rules name (made from the database's own shape: delete-person-seed.js),
// plus the rows that hang off those, plus an earlier duplicate made one
// with them. After the delete:
//
//   · every row of every table, read as text, holds no marker and no id
//     (allowed: the bare id in erased_persons and in an entry's entity_id)
//   · every GET route the server has registered, called as a manager, a
//     treasurer, staff, a volunteer and signed out, answers no marker
//   · the export, the event feed, search by name, phone, email and address
//   · the books still verify
//   · a second person is unchanged, row for row; so is a second campaign
//
// And the guard: a column the database has that names a person, or looks
// like an email, phone, name or address, and has no rule, fails here.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, Client, own } from './helpers.js';
import { app } from '../index.js';
import { verifyChain } from '../lib/events.js';
import { TABLES, unregistered } from '../ext/deletepeople/registry.js';
import { rowMaker, MARK, MARK_DIGITS } from './delete-person-seed.js';

let db, mgr, ws, mgrId, other, otherWs, target, dupe, keep, seed;
const clients = {};
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const join = async (role, name) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`iso-${name}@example.org`), role }));
  const c = new Client();
  ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
  return c;
};

// Every row of the campaign (and of the tables no campaign owns), as text.
const allRows = async (wsId = ws) => {
  const out = [];
  for (const t of seed.tables) {
    const cols = t === 'events' ? "seq::text || ' ' || action || ' ' || entity_type || ' ' || payload::text" : 'x::text';
    const { rows } = await db.query(`select ${cols} as r from "${t}" x${seed.hasWs(t) ? ' where x.workspace_id = $1' : ''}`, seed.hasWs(t) ? [wsId] : []);
    for (const r of rows) out.push({ t, r: String(r.r) });
  }
  return out;
};
const pair = (a, b) => { const [x, y] = [a, b].sort(); return { person_a: x, person_b: y }; };
const needles = () => [MARK, MARK_DIGITS, '555-0999', target.id, dupe.id];
const found = (text, list = needles()) => { const low = String(text).toLowerCase(); return list.find((x) => low.includes(String(x).toLowerCase())) || null; };

// Every GET address the server answers, a person's id in every blank.
const getPaths = () => [...new Set(app.routes.filter((r) => r.method === 'GET').map((r) => r.path))]
  .filter((p) => !p.includes('*'))
  .map((p) => p.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?\??/g, target.id));
const read = async (path, cookie) => {
  const res = await Promise.race([
    app.request(path, { headers: cookie ? { cookie } : {} }),
    new Promise((resolve) => { setTimeout(() => resolve(null), 15000); }),
  ]);
  if (!res) return { status: 0, text: '' };
  const type = res.headers.get('content-type') || '';
  if (/event-stream/.test(type)) { res.body?.cancel?.().catch(() => {}); return { status: res.status, text: '' }; }
  const text = await Promise.race([res.text(), new Promise((resolve) => { setTimeout(() => resolve(''), 15000); })]);
  return { status: res.status, text: `${text} ${[...res.headers.entries()].join(' ')}` };
};
const SEARCHES = () => [
  `/api/persons?q=${MARK}`, `/api/persons?q=${MARK_DIGITS}`, `/api/persons?q=${MARK}%40example.org`, `/api/persons?q=999+${MARK}`,
  '/api/persons?limit=500', '/api/events?limit=1000', '/api/export', '/api/duplicates', '/api/map/doors', '/api/contacts', '/api/signs',
  `/api/search?q=${MARK}`, `/api/people/search?q=${MARK}`,
];

before(async () => {
  db = await freshDb();
  mgr = new Client();
  const up = (await mgr.signup({ workspaceName: 'Isolation', jurisdiction: 'bc-municipal' })).json;
  ws = up.workspace.id; mgrId = up.user.id;
  clients.manager = mgr;
  clients.treasurer = await join('treasurer', 'Tia');
  clients.staff = await join('staff', 'Sam');
  clients.volunteer = await join('volunteer', 'Vi');
  clients['signed out'] = new Client();
  other = new Client();
  otherWs = (await other.signup({ workspaceName: 'Next door' })).json.workspace.id;
  const theirs = await other.createPerson('Nell Nextdoor', { email: 'nell@example.org', phone: '604-555-0888' });
  ok(await other.action('contact.log', { person_id: theirs.id, channel: 'door', outcome: 'contacted', note: 'next door' }));
  seed = await rowMaker(db, { ws, user: mgrId });
  ok(await mgr.action('workspace.deletePeople', { on: true }));
});

test('the guard: every column that names a person or looks like an email, phone, name or address has a rule', async () => {
  assert.deepEqual(await unregistered(db), [], 'give each of these a rule in server/ext/deletepeople/registry.js');
  // And it bites: a new table with a person in it is caught.
  await db.query('create table zz_guard_probe (id uuid primary key, person_id uuid, home_address text, label text)');
  try {
    assert.deepEqual(await unregistered(db), ['zz_guard_probe.home_address', 'zz_guard_probe.person_id']);
  } finally {
    await db.query('drop table zz_guard_probe');
  }
  // Every table a rule names exists (a rule for a table that was renamed is no rule).
  for (const t of Object.keys(TABLES)) assert.ok(seed.tables.includes(t), `${t}: no such table`);
});

test('the app’s own files are kept on a phone, never anyone’s data: the service worker never keeps /api', () => {
  const src = readFileSync(new URL('../../web/public/sw.js', import.meta.url), 'utf8');
  const never = /const NEVER = (\/.*\/);/.exec(src);
  assert.ok(never, 'sw.js: the NEVER rule');
  const re = new RegExp(never[1].slice(1, -1));
  for (const p of ['/api/persons', '/api/persons/x', '/api/export', '/api/turfs/x/walk', '/api/map/doors']) assert.ok(re.test(p), p);
  const at = src.indexOf("self.addEventListener('fetch'");
  assert.ok(at > 0 && /NEVER\.test\(/.test(src.slice(at)), 'the fetch handler asks NEVER');
});

test('deleted: nothing about the person in any table, any GET route for any role, the export, the feed or search', async () => {
  target = await mgr.createPerson(`Zed ${MARK}`, {
    email: `${MARK}@example.org`, phone: '604-555-0999', address: `999 ${MARK} Way`, city: `${MARK}ville`, postal: 'V0V 0Z9',
    tags: [`${MARK}-tag`], socials: { x: `@${MARK}` },
  });
  dupe = await mgr.createPerson(`Zed ${MARK}`, { email: `old.${MARK}@example.org`, phone: '604-555-0999' });
  keep = await mgr.createPerson('Kay Kqvkeep', { email: 'kqvkeep@example.org', phone: '604-555-0777', address: '7 Kqvkeep Rd', tags: ['kqvkeep-tag'] });
  ok(await mgr.action('contact.log', { person_id: dupe.id, channel: 'door', outcome: 'contacted', note: `${MARK} said hello before the merge` }));
  ok(await mgr.action('person.merge', { keep: target.id, drop: dupe.id }));
  ok(await mgr.action('contact.log', { person_id: target.id, channel: 'door', outcome: 'contacted', note: `${MARK} at the door` }));
  ok(await mgr.action('contact.log', { person_id: keep.id, channel: 'door', outcome: 'contacted', note: 'kqvkeep at the door' }));
  ok(await mgr.action('person.update', { id: target.id, tags: [`${MARK}-tag`, `${MARK}-two`] }));
  ok(await mgr.action('list.create', { name: 'Both', kind: 'people', person_ids: [target.id, keep.id] }));
  ok(await mgr.action('list.create', { name: 'Keep only', kind: 'people', person_ids: [keep.id] }));
  ok(await mgr.action('sign.place', { person_id: keep.id, kind: 'lawn', address: '7 Kqvkeep Rd' }));

  // A row in every table the rules say is theirs, and the rows that hang off those.
  const failed = [];
  const seeded = [];
  const linked = Object.entries(TABLES).filter(([t, r]) => ['delete', 'special'].includes(r.rule) && t !== 'persons');
  for (const [t, rule] of linked) {
    // A thank-you hangs off a gift, and a gift blocks the delete: it cannot exist for someone who can be deleted.
    if (t === 'gift_thanks') continue;
    const set = {};
    const by = rule.by || ['person_id'];
    if (t === 'subscriptions') set.email = `${MARK}@example.org`;
    else {
      set[by[0]] = target.id;
      for (const more of by.slice(1)) set[more] = keep.id;
      for (const c of rule.nulls || []) set[c] = target.id;
    }
    if (t === 'texting_conversations') set.phone = '+16045550999';
    // A seat on someone else's event booking stays, emptied of them: its
    // codes are the seat's, never the person's (ext/gatherings).
    if (t === 'tickets') Object.assign(set, { short_code: 'ABC234', code_hash: `seat-${MARK.length}` });
    if (t === 'relationships' || t === 'person_not_dupes') [set[by[0]], set[by[1]]] = [target.id, keep.id].sort();
    try {
      const row = await seed.make(t, set, { mark: true, person: target.id });
      seeded.push(t);
      for (const ch of seed.childrenOf(t)) {
        if (TABLES[ch.t]?.rule === 'blocks' || ch.t === t) continue;
        const cset = { [ch.col]: row[ch.refcol] };
        if (seed.fkOf(ch.t, 'person_id')?.ref === 'persons') cset.person_id = target.id;
        try { await seed.make(ch.t, cset, { mark: true, person: target.id }); seeded.push(`${t} → ${ch.t}`); } catch (e) { failed.push(`${t} → ${ch.t}: ${e.message}`); }
      }
    } catch (e) { failed.push(`${t}: ${e.message}`); }
  }
  // Rows on other people that name them: emptied, the rows kept.
  const rel = await seed.make('relationships', { ...pair(keep.id, (await mgr.createPerson('Third Kqvkeep')).id), from_person: target.id, brought_in: target.id });
  // Queued work and a phone's write key that name them.
  await seed.make('jobs', { payload: JSON.stringify({ person_id: target.id, note: MARK }), status: 'pending' });
  await seed.make('client_writes', { entity_id: target.id });
  assert.deepEqual(failed, [], 'a table the row maker could not fill: give it a value here, do not skip it');

  // Before: the markers are there to be found (the reading below is not vacuous).
  const before0 = await allRows();
  const tablesWith = new Set(before0.filter((x) => found(x.r)).map((x) => x.t));
  for (const [t] of linked) assert.ok(t === 'gift_thanks' || tablesWith.has(t), `${t}: nothing of theirs was seeded`);
  assert.ok(tablesWith.has('texting_messages') && tablesWith.has('letter_versions') && tablesWith.has('jobs') && tablesWith.has('events'));
  const pathsBefore = [];
  for (const p of [...getPaths(), ...SEARCHES()]) if (found((await read(p, mgr.cookie)).text)) pathsBefore.push(p);
  assert.ok(pathsBefore.length >= 8, `only ${pathsBefore.length} reads showed the person before: ${pathsBefore.join(' ')}`);
  for (const must of [`/api/persons/${target.id}`, '/api/export', '/api/events?limit=1000', `/api/persons?q=${MARK}`, `/api/persons?q=${MARK_DIGITS}`]) {
    assert.ok(pathsBefore.includes(must), `${must} did not show the person before`);
  }
  const keepBefore = before0.filter((x) => found(x.r, ['kqvkeep', keep.id]) && !found(x.r)).map((x) => `${x.t} ${x.r}`).sort();
  const nextDoorBefore = (await allRows(otherWs)).filter((x) => seed.hasWs(x.t) && x.t !== 'sessions').map((x) => `${x.t} ${x.r}`).sort();
  const eventsBefore = Number((await db.query('select count(*)::int as n from events where workspace_id = $1', [ws])).rows[0].n);

  const pre = ok(await mgr.get(`/api/people/delete/preview?person=${target.id}`), 'preview');
  assert.equal(pre.merged, 1);
  const done = ok(await mgr.action('person.delete', { person: target.id, token: pre.token, typed: target.name }), 'delete');
  assert.equal(done.deleted, 1);

  // 1. Every row of every table.
  const after = await allRows();
  const leaks = [];
  for (const x of after) {
    if (x.t === 'erased_persons') continue;
    // Its own record and summary name the delete, never the person.
    const hit = found(x.r);
    if (hit) leaks.push(`${x.t}: ${hit}: ${x.r.slice(0, 200)}`);
  }
  assert.deepEqual(leaks, [], 'rows that still hold something of theirs');
  const erased = (await db.query('select person_id from erased_persons where workspace_id = $1', [ws])).rows.map((r) => r.person_id).sort();
  assert.deepEqual(erased, [target.id, dupe.id].sort());
  // The entries about them are still entries: the id only, in entity_id.
  assert.ok(Number((await db.query('select count(*)::int as n from events where workspace_id = $1 and entity_id = $2 and erased_at is not null', [ws, target.id])).rows[0].n) >= 2);
  // What named them on someone else's row is emptied, and the row stays.
  const relNow = (await db.query('select from_person, brought_in from relationships where id = $1', [rel.id])).rows[0];
  assert.deepEqual(relNow, { from_person: null, brought_in: null });
  const job = (await db.query("select status, payload from jobs where workspace_id = $1 and status = 'cancelled'", [ws])).rows;
  assert.ok(job.some((j) => JSON.stringify(j.payload) === '{}'), 'the queued work that named them: cancelled and blanked');

  // 2. Every GET route, as each role and signed out.
  const paths = [...getPaths(), ...SEARCHES()];
  assert.ok(paths.length > 200, `${paths.length} routes`);
  const shown = [];
  for (const [role, c] of Object.entries(clients)) {
    for (const p of paths) {
      const r = await read(p, c.cookie);
      // The feed and the export carry History, where an entry about them keeps
      // its bare id (entity_id) and nothing else; the export also lists the ids kept.
      const bareIdAllowed = /^\/api\/(events|export)(\?|$)/.test(p);
      const hit = found(r.text.replaceAll(target.id, p.includes(target.id) ? '' : target.id), bareIdAllowed ? needles().slice(0, 3) : needles());
      if (hit) shown.push(`${role} GET ${p}: ${hit}`);
      assert.notEqual(r.status, 500, `${role} GET ${p} failed`);
    }
  }
  assert.deepEqual(shown, [], 'reads that still show something of theirs');
  // The old profile link says so, with no name, to everyone signed in.
  for (const role of ['manager', 'treasurer', 'staff', 'volunteer']) {
    const r = await clients[role].get(`/api/persons/${target.id}`);
    assert.equal(r.status, 410, role);
    assert.deepEqual(r.json, { error: 'This person was deleted', deleted: true });
  }

  // 3. The books verify, and say how many entries had details removed.
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.ok(v.erased >= 6, `${v.erased} entries blanked`);
  assert.equal(v.checked, eventsBefore + 3, 'two voids (the record and its earlier duplicate) and the summary');

  // 4. The second person: unchanged, row for row.
  const keepAfter = after.filter((x) => found(x.r, ['kqvkeep', keep.id])).map((x) => `${x.t} ${x.r}`).sort();
  assert.deepEqual(keepAfter.filter((r) => !r.startsWith('relationships ')), keepBefore.filter((r) => !r.startsWith('relationships ')));
  const k = ok(await mgr.get(`/api/persons/${keep.id}`));
  assert.equal(k.person.name, 'Kay Kqvkeep');
  assert.equal(k.contacts.length, 1);

  // 5. The campaign next door: unchanged.
  const nextDoorAfter = (await allRows(otherWs)).filter((x) => seed.hasWs(x.t) && x.t !== 'sessions').map((x) => `${x.t} ${x.r}`).sort();
  assert.deepEqual(nextDoorAfter, nextDoorBefore);
  assert.equal((await verifyChain(db, otherWs)).erased, 0);
});
