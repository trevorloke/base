// When a visitor's sample is deleted, nothing of it is left (DEMO.md 3.4,
// 4.1): after the sweep no row in any table holds the campaign's id or its
// two accounts' ids. The test reads the database's own list of columns, so
// a table added later is checked the day it is added: one that keeps a
// campaign's rows with no link that deletes them fails here. Only the day's
// counts stay.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { emptyServer, restore, asDemo, visitor } = await import('./demo-helpers.js');
const { sweep } = await import('../demo/sweep.js');
const { sandboxOf } = await import('../demo/sandbox.js');

let db;
beforeEach(async () => { db = await emptyServer(); });
afterEach(restore);
const HOUR = 3_600_000;
const quiet = () => {};
const moveClock = (ms) => { process.env.BASE_CLOCK_SHIFT_MS = String(ms); };
const one = async (sql, args) => Number((await db.query(sql, args)).rows[0].n);

// Every column that can hold an id, in every table of the app's own.
const idColumns = async () => (await db.query(
  `select c.table_name as t, c.column_name as col from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and (c.data_type = 'uuid' or (c.data_type in ('text', 'character varying') and c.column_name ~ '(^|_)(id|by|user|workspace|actor|owner|person)(_|$)'))`,
)).rows;
const holding = async (ids) => {
  const found = [];
  for (const { t, col } of await idColumns()) {
    const n = await one(`select count(*) as n from "${t}" where "${col}"::text = any ($1::text[])`, [ids]);
    if (n) found.push(`${t}.${col}: ${n}`);
  }
  return found;
};

test('after the sweep no row in any table holds the sample’s id or its accounts’ ids; another visitor’s sample is whole; the counts stay', async () => {
  await asDemo(db, { DEMO_WRITES_PER_10S: '1000' });
  const a = await visitor(db, { ip: '203.0.113.1' });
  const row = await sandboxOf(db, a.id);
  const ids = [a.id, row.manager_id, row.volunteer_id];
  // The visitor uses it, as both accounts, so more tables hold its rows.
  const person = (await db.query('select id from persons where workspace_id = $1 limit 1', [a.id])).rows[0].id;
  const did = [];
  for (const [name, input] of [['tag.create', { name: 'Sample tag' }], ['person.update', { id: person, notes: 'A sample note' }],
    ['contact.log', { person_id: person, channel: 'door', outcome: 'no_answer' }], ['intake.key.create', { name: 'Website' }]]) {
    did.push((await a.c.action(name, input)).status);
  }
  assert.ok(did.filter((s) => s === 200).length >= 2, `the visitor's own changes: ${did}`);
  assert.equal((await a.c.get('/site/')).status, 200); // the website's first pages are made on first use
  assert.equal((await a.c.reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 200);
  assert.equal((await a.c.get('/api/auth/me')).status, 200);
  const before = await holding(ids);
  assert.ok(before.length > 15, `the sample's rows are in ${before.length} columns before`);
  for (const t of ['events.', 'persons.', 'sessions.', 'memberships.', 'users.']) assert.ok(before.some((x) => x.startsWith(t)), t);

  // Three hours later another visitor starts one: theirs must not be touched.
  moveClock(3 * HOUR);
  const b = await visitor(db, { ip: '203.0.113.2' });
  const peopleB = await one('select count(*) as n from persons where workspace_id = $1', [b.id]);

  moveClock(24 * HOUR - 60_000);
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 0, recycled: 0 }, 'at 23:59 it is alive');
  assert.equal((await a.c.get('/api/auth/me')).status, 200);
  moveClock(24 * HOUR + 1000);
  assert.equal((await a.c.get('/api/auth/me')).status, 410, 'at 24:00 its visitor is told it ended');
  assert.deepEqual(await sweep(db, quiet), { ended: 1, failed: 0, stuck: 0, recycled: 0 });
  assert.deepEqual(await holding(ids), [], 'nothing of the sample is left anywhere');

  // The other visitor's sample is whole, and still theirs.
  assert.equal(await one('select count(*) as n from persons where workspace_id = $1', [b.id]), peopleB);
  assert.equal((await b.c.get('/api/auth/me')).status, 200);
  assert.equal(await one('select count(*) as n from workspaces'), 1);
  // Only counts stay: how many were made and ended, by day.
  const counts = Object.fromEntries((await db.query('select what, sum(n) as n from demo_counts group by what')).rows.map((r) => [r.what, Number(r.n)]));
  assert.deepEqual(counts, { made: 2, as_volunteer: 1, ended: 1 });
  const cols = (await db.query("select column_name from information_schema.columns where table_name = 'demo_counts' order by 1")).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['country', 'day', 'kind', 'n', 'place', 'what'], 'the counts have no column that could hold a visitor');
  // The sign-in that outlived its sample is simply not signed in.
  assert.equal((await a.c.get('/api/auth/me')).status, 401);
});

test('every table that keeps a campaign’s rows either deletes them with the campaign or is emptied by the sweep: none is forgotten', async () => {
  await asDemo(db);
  // The tables with a workspace_id and no link that deletes with the campaign.
  const loose = (await db.query(
    `select c.table_name as t from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.column_name = 'workspace_id'
        and not exists (select 1 from pg_constraint k where k.contype = 'f' and k.confrelid = 'public.workspaces'::regclass and k.confdeltype = 'c'
          and k.conrelid = format('public.%I', c.table_name)::regclass)
      order by 1`,
  )).rows.map((r) => r.t);
  assert.ok(loose.length >= 1, 'there are such tables today (Google connections, files, ladders)');
  // A made-up row in each, for a sample; then the sweep.
  const a = await visitor(db);
  const put = [];
  for (const t of loose) {
    const cols = (await db.query(
      "select column_name as c, data_type as d from information_schema.columns where table_schema = 'public' and table_name = $1 and is_nullable = 'NO' and column_default is null", [t],
    )).rows;
    const value = (c) => {
      if (c.c === 'workspace_id') return a.id;
      if (c.d === 'uuid') return '00000000-0000-4000-8000-00000000abcd';
      if (/int|numeric|double/.test(c.d)) return 1;
      if (/bool/.test(c.d)) return true;
      if (/timestamp|date/.test(c.d)) return new Date();
      if (/json/.test(c.d)) return '{}';
      return `sample-${Math.random().toString(36).slice(2, 8)}`;
    };
    try {
      await db.query(`insert into "${t}" (${cols.map((c) => `"${c.c}"`).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map(value));
      put.push(t);
    } catch { /* a table with rules of its own that a made-up row does not meet */ }
  }
  assert.ok(put.length >= 1, `a row was put in ${put.length} of ${loose.length} such tables (${loose.join(', ')})`);
  moveClock(24 * HOUR + 1000);
  assert.equal((await sweep(db, quiet)).ended, 1);
  for (const t of loose) {
    assert.equal(await one(`select count(*) as n from "${t}" where workspace_id = $1`, [a.id]), 0, `${t} still holds the deleted sample's rows`);
  }
});

test('every account that was only in the sample goes with it, not just its two made-up ones; an account also in another sample stays', async () => {
  await asDemo(db);
  const { newId } = await import('../lib/events.js');
  const a = await visitor(db, { ip: '203.0.113.1' });
  const b = await visitor(db, { ip: '203.0.113.2' });
  // Nobody can join a sample (demo-closed.test.js). If an account ever were in one:
  const only = newId();
  const both = newId();
  await db.query("insert into users (id, email, name, password_hash) values ($1, 'sample.only@example.org', 'Sample Only', 'none'), ($2, 'sample.both@example.org', 'Sample Both', 'none')", [only, both]);
  await db.query("insert into memberships (user_id, workspace_id, role) values ($1, $3, 'staff'), ($2, $3, 'staff'), ($2, $4, 'staff')", [only, both, a.id, b.id]);
  await db.query("insert into sessions (token_hash, user_id, workspace_id, expires_at) values ('sample-token-hash', $1, $2, now() + interval '30 days')", [only, a.id]);
  moveClock(1000);
  assert.deepEqual((await a.c.reqWith('POST', '/api/demo/end', {})).json, { ended: true });
  assert.deepEqual(await holding([a.id, only]), [], 'nothing of the sample or of the account that was only in it');
  const left = (await db.query('select email from users order by email')).rows.map((r) => r.email.replace(/-[0-9a-f]{16}@/, '@'));
  assert.deepEqual(left, ['manager@demo.invalid', 'sample.both@example.org', 'volunteer@demo.invalid'], 'the other sample’s accounts are untouched');
  moveClock(24 * HOUR + 2000);
  await sweep(db, quiet);
  assert.equal(await one('select count(*) as n from users'), 0, 'after the last sample ends, no account is left');
  assert.equal(await one('select count(*) as n from sessions'), 0);
});
