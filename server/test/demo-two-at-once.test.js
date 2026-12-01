// Two visitors at the same moment (DEMO.md 3.4). On a real Postgres, with
// several connections, the demo's own doors are asked at once: one sample
// waiting in the pool is handed to exactly one of two visitors and the
// other gets one made for them; one browser pressing "Open my sample" twice
// at once ends with one sample; and the sweep, run twice at once, deletes a
// sample once. (scripts/test-pg.mjs runs this file on a
// throwaway Postgres; on the built-in database, which has one connection,
// the same steps run one after another and must still hold.)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { emptyServer, restore, asDemo, visitor } = await import('./demo-helpers.js');
const { refillPool } = await import('../demo/sandbox.js');
const { sweep } = await import('../demo/sweep.js');

let db;
beforeEach(async () => { db = await emptyServer(); });
afterEach(restore);
const quiet = () => {};
const n = async (sql, args = []) => Number((await db.query(sql, args)).rows[0].n);

test('one sample in the pool, two visitors at once: it goes to exactly one of them, and each ends with a whole sample of their own', async () => {
  await asDemo(db, { DEMO_POOL: '1' });
  assert.equal(await refillPool(db, quiet), 1);
  const pooled = (await db.query("select workspace_id from demo_sandboxes where state = 'pooled'")).rows[0].workspace_id;
  process.env.DEMO_POOL = '0';
  const [a, b] = await Promise.all([visitor(db, { ip: '203.0.113.1' }), visitor(db, { ip: '203.0.113.2' })]);
  assert.equal(a.res.status, 201, JSON.stringify(a.res.json));
  assert.equal(b.res.status, 201, JSON.stringify(b.res.json));
  const mine = [(await a.c.get('/api/auth/me')).json.workspace.id, (await b.c.get('/api/auth/me')).json.workspace.id];
  assert.notEqual(mine[0], mine[1], 'two visitors never share a sample');
  assert.equal(mine.filter((id) => id === pooled).length, 1, 'the pooled one went to exactly one');
  assert.equal(await n("select count(*) as n from demo_sandboxes where state = 'ready'"), 2);
  assert.equal(await n('select count(*) as n from workspaces'), 2);
  for (const id of mine) {
    assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), 13);
    assert.equal(await n('select count(*) as n from memberships where workspace_id = $1', [id]), 2);
    assert.equal(await n('select count(*) as n from sessions where workspace_id = $1', [id]), 1);
  }
});

test('the sweep run twice at once deletes an ended sample once, and counts it once', async () => {
  await asDemo(db);
  await visitor(db, { ip: '203.0.113.1' });
  await visitor(db, { ip: '203.0.113.2' });
  process.env.BASE_CLOCK_SHIFT_MS = String(24 * 3_600_000 + 1000);
  const [x, y] = await Promise.all([sweep(db, quiet), sweep(db, quiet)]);
  assert.equal(x.ended + y.ended, 2, JSON.stringify([x, y]));
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  assert.equal(await n('select count(*) as n from users'), 0);
  assert.equal(await n("select coalesce(sum(n), 0) as n from demo_counts where what = 'ended'"), 2);
});

test('one browser pressing Change twice at once ends with one whole sample, and the one it held is gone', async () => {
  await asDemo(db);
  const first = await visitor(db, { ip: '203.0.113.5' });
  assert.equal(first.res.status, 201);
  const press = () => first.c.reqWith('POST', '/api/demo/sandbox', { kind: 'political', place: 'vancouver' }, { 'x-forwarded-for': '203.0.113.5' });
  const [x, y] = await Promise.all([press(), press()]);
  assert.deepEqual([x.status, y.status], [201, 201], JSON.stringify([x.json, y.json]));
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  assert.equal(await n('select count(*) as n from workspaces where id = $1', [first.id]), 0);
  const id = (await first.c.get('/api/auth/me')).json.workspace.id;
  assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), 13);
  assert.equal(await n('select count(*) as n from sessions'), 1);
});
