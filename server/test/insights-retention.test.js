// Website numbers' clean-up (ext/insights/jobs.js site.insights.daily):
// the day's marks and salts go once older than yesterday, the numbers once
// older than 25 months; nothing else of anyone's is touched; a day's run is
// queued once (its key), runs the same twice, and queues the next days only
// while the numbers are on. The Monday email is queued only when a manager
// turned it on.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { runDueJobs } from '../lib/jobs.js';
import { runDaily, queueDaily, addDays } from '../ext/insights/jobs.js';
import { _resetForTest } from '../ext/insights/count.js';

const { ok, campaign } = await import('./site-helpers.js');

let C;
before(async () => {
  C = await campaign();
  ok(await C.mgr.get('/api/site'));
  _resetForTest();
});

const DAY = '2026-12-07'; // a Monday
const count = async (table) => (await C.db.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [C.ws])).rows[0].n;
const days = async (table) => (await C.db.query(`select day::text as day from ${table} where workspace_id = $1 order by day`, [C.ws])).rows.map((r) => String(r.day).slice(0, 10));

const seed = async () => {
  for (const d of [addDays(DAY, -3), addDays(DAY, -2), addDays(DAY, -1), DAY]) {
    await C.db.query('insert into site_visit_salts (workspace_id, day, salt) values ($1, $2, $3) on conflict do nothing', [C.ws, d, `salt-${d}`]);
    await C.db.query("insert into site_visit_seen (workspace_id, day, site_key, scope, hash) values ($1, $2, '', '', $3) on conflict do nothing", [C.ws, d, `h${d.replace(/-/g, '')}`.padEnd(32, '0')]);
  }
  for (const d of ['2024-10-01', '2024-11-30', addDays(DAY, -1)]) {
    await C.db.query("insert into site_stats_daily (workspace_id, site_key, day, dim, key, views) values ($1, '', $2, 'total', '', 1) on conflict do nothing", [C.ws, d]);
  }
};

test('the day’s run keeps yesterday and today, and 25 months of numbers; nothing else is touched', async () => {
  await seed();
  const persons = await count('persons');
  const pages = await count('site_pages');
  const actions = await count('site_actions');
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: DAY } });
  assert.deepEqual(await days('site_visit_salts'), [addDays(DAY, -1), DAY]);
  assert.deepEqual(await days('site_visit_seen'), [addDays(DAY, -1), DAY]);
  assert.deepEqual(await days('site_stats_daily'), ['2024-11-30', addDays(DAY, -1)]);
  assert.equal(await count('persons'), persons);
  assert.equal(await count('site_pages'), pages);
  assert.equal(await count('site_actions'), actions);
  // The same day again changes nothing.
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: DAY } });
  assert.deepEqual(await days('site_visit_salts'), [addDays(DAY, -1), DAY]);
  assert.deepEqual(await days('site_stats_daily'), ['2024-11-30', addDays(DAY, -1)]);
});

const jobs = async (kind) => (await C.db.query(
  "select key, status from jobs where workspace_id = $1 and kind = $2 order by key", [C.ws, kind],
)).rows;

test('off: no next days are queued; on: the next three, each once; the Monday email only when asked', async () => {
  await C.db.query("delete from jobs where workspace_id = $1 and kind like 'site.insights.%'", [C.ws]);
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: DAY } });
  assert.deepEqual(await jobs('site.insights.daily'), [], 'off: nothing more');
  ok(await C.mgr.action('workspace.insights', { on: true }));
  await C.db.query("delete from jobs where workspace_id = $1 and kind like 'site.insights.%'", [C.ws]);
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: DAY } });
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: DAY } });
  assert.deepEqual((await jobs('site.insights.daily')).map((j) => j.key), [1, 2, 3].map((n) => `site.insights.daily:${addDays(DAY, n)}`));
  assert.deepEqual(await jobs('site.insights.weekly'), [], 'the Monday email is off unless asked');
  ok(await C.mgr.action('site.insights.save', { weekly_email: true }));
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: DAY } });
  assert.deepEqual((await jobs('site.insights.weekly')).map((j) => j.key), [`site.insights.weekly:${DAY}`]);
  await runDaily(C.db, { workspace_id: C.ws, payload: { day: addDays(DAY, 1) } });
  assert.equal((await jobs('site.insights.weekly')).length, 1, 'only on a Monday');
});

test('the runner runs them: a due day and the Monday email (which sends nothing without an email service)', async () => {
  await C.db.query("delete from jobs where workspace_id = $1 and kind like 'site.insights.%'", [C.ws]);
  await queueDaily(C.db, C.ws, '2026-01-05');
  await queueDaily(C.db, C.ws, '2026-01-05');
  assert.equal((await jobs('site.insights.daily')).length, 3, 'queued once a day');
  const r = await runDueJobs(C.db, { workspaceId: C.ws, limit: 50 });
  assert.equal(r.failed, 0);
  assert.ok(r.ran >= 3);
});
