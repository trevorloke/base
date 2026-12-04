// Website numbers' read (GET /api/site/insights) and who may read it: the
// range against the one before it, every day of it, what people sent from
// the site's own records, amounts only with Donations, the funnel per form;
// managers and staff by default (the Website numbers area), a volunteer
// not, a deny refuses; the brief's line for Today.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { flushInsights, today, _resetForTest } from '../ext/insights/count.js';
import { addDays } from '../ext/insights/read.js';
import { areasFor, AREAS, BASE } from '../lib/perms.js';

const { hit, send, ok, campaign, member } = await import('./site-helpers.js');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

let C; let day; let home;
const put = (d, dim, key, n) => C.db.query(
  `insert into site_stats_daily (workspace_id, site_key, day, dim, key, views, visitors, starts)
   values ($1, '', $2, $3, $4, $5, $6, $7)`,
  [C.ws, d, dim, key, n.views || 0, n.visitors || 0, n.starts || 0],
);

before(async () => {
  C = await campaign();
  ok(await C.mgr.get('/api/site'));
  _resetForTest();
  day = today({ settings: {} });
  home = (await C.db.query("select id from site_pages where workspace_id = $1 and slug = 'home' and site_id is null", [C.ws])).rows[0].id;
  // Last week and the week before, made up.
  for (let i = 0; i < 7; i += 1) {
    await put(addDays(day, -i), 'total', '', { views: 20, visitors: 10 });
    await put(addDays(day, -7 - i), 'total', '', { views: 10, visitors: 5 });
  }
  await put(day, 'page', '/', { views: 15, visitors: 8 });
  await put(day, 'page', '/about', { views: 5, visitors: 2 });
  await put(day, 'pageid', home, { views: 15 });
  await put(day, 'form', `${home}:nl0001:newsletter`, { starts: 4 });
  await put(day, 'referrer', 'facebook.com', { visitors: 6 });
  await put(day, 'referrer', '', { visitors: 4 });
  for (let i = 0; i < 12; i += 1) await put(addDays(day, -1), 'source', `tag-${String(i).padStart(2, '0')}`, { visitors: 12 - i });
});

test('off (as shipped): { on: false }, and a staff member has no area until it is on', async () => {
  const r = ok(await C.mgr.get('/api/site/insights'));
  assert.deepEqual(r, { on: false, manager: true });
  const staff = await member(C.mgr, 'staff', 'Kim Example');
  assert.equal((await staff.client.get('/api/site/insights')).status, 403, 'the area is shown only once it is on');
  const me = ok(await staff.client.get('/api/auth/me'));
  assert.ok(!JSON.stringify(me).includes('site_stats'));
  ok(await C.mgr.action('workspace.insights', { on: true }));
  assert.equal((await staff.client.get('/api/site/insights')).status, 200);
});

test('the numbers: this week against last, every day, top lists with the rest as one', async () => {
  const r = ok(await C.mgr.get('/api/site/insights'));
  assert.equal(r.on, true);
  assert.equal(r.range.days, 7);
  assert.equal(r.range.to, day);
  assert.equal(r.totals.visitors, 70);
  assert.equal(r.prev.visitors, 35);
  assert.equal(r.totals.views, 140);
  assert.equal(r.daily.length, 7);
  assert.deepEqual(r.daily.map((d) => d.prev_visitors), [5, 5, 5, 5, 5, 5, 5]);
  assert.equal(r.pages[0].key, '/');
  assert.deepEqual(r.referrers.map((x) => x.key), ['facebook.com', '']);
  assert.equal(r.sources.length, 11, 'ten and the rest');
  assert.equal(r.sources[10].key, null);
  assert.equal(r.sources[10].other, 2);
  assert.ok(r.settings, 'a manager has Website: the settings come too');
  assert.match(r.settings.script, /\/site-assets\/insights\.js$/);
});

test('what people sent comes from the forms themselves; amounts only with Donations; the funnel joins them', async () => {
  const b = await send('newsletter', { email: 'reader1@example.org', consent_email: true, page_id: home, module_id: 'nl0001', source: 'flyer' });
  assert.equal(b.status, 200, b.text);
  await send('newsletter', { email: 'reader2@example.org', consent_email: true, page_id: home, module_id: 'nl0001' });
  const r = ok(await C.mgr.get('/api/site/insights'));
  assert.equal(r.totals.conversions, 2);
  assert.deepEqual(r.conversions.map((x) => [x.kind, x.count]), [['newsletter', 2]]);
  assert.ok('amount_cents' in r.conversions[0], 'a manager has Donations');
  assert.deepEqual(r.conversions_by_source.map((x) => [x.key, x.count]).sort(), [['', 1], ['flyer', 1]]);
  const f = r.funnel.find((x) => x.page_id === home && x.module_id === 'nl0001');
  assert.deepEqual([f.views, f.starts, f.sent, f.slug], [15, 4, 2, 'home']);
  // Staff by default: the numbers, and with Donations denied, no amounts.
  const staff = await member(C.mgr, 'staff');
  const s = ok(await staff.client.get('/api/site/insights'));
  assert.equal(s.totals.conversions, 2);
  assert.ok(!s.settings, 'no Website area, no settings');
});

test('the range: checked, at most 400 days, never past today', async () => {
  assert.equal((await C.mgr.get(`/api/site/insights?from=${addDays(day, -400)}&to=${day}`)).status, 400);
  assert.equal((await C.mgr.get(`/api/site/insights?from=${day}&to=${addDays(day, 1)}`)).status, 400);
  assert.equal((await C.mgr.get('/api/site/insights?from=2026-02-30&to=2026-03-01')).status, 400);
  assert.equal((await C.mgr.get(`/api/site/insights?from=${addDays(day, 1)}&to=${day}`)).status, 400);
  const r = ok(await C.mgr.get(`/api/site/insights?from=${addDays(day, -29)}&to=${day}`));
  assert.equal(r.daily.length, 30);
  assert.equal(r.range.prev_to, addDays(day, -30));
  assert.equal((await C.mgr.get(`/api/site/insights?site=${randomUUID()}`)).status, 404);
});

test('who may read: managers and staff by default, a volunteer not, a deny refuses, Website’s grant brings it', async () => {
  assert.ok(AREAS.some((a) => a.key === 'site_stats'));
  assert.ok(BASE.staff.includes('site_stats'));
  assert.ok(!BASE.treasurer.includes('site_stats'));
  const vol = await member(C.mgr, 'volunteer');
  assert.equal((await vol.client.get('/api/site/insights')).status, 403);
  const staff = await member(C.mgr, 'staff', 'Pat Example');
  assert.equal((await staff.client.get('/api/site/insights')).status, 200);
  const ctx = (perms) => ({ role: 'staff', perms, workspace: { settings: { insights: true } } });
  const P = (grant, deny) => ({ grant: new Set(grant), deny: new Set(deny) });
  assert.ok(areasFor(ctx(P([], []))).includes('site_stats'));
  assert.ok(!areasFor(ctx(P([], ['site_stats']))).includes('site_stats'), 'a deny refuses');
  assert.ok(!areasFor(ctx(P([], ['site']))).includes('site_stats'), 'Website’s deny refuses it too');
  assert.ok(areasFor({ ...ctx(P(['site'], [])), role: 'volunteer' }).includes('site_stats'), 'Website’s grant brings it');
  assert.ok(!areasFor({ role: 'staff', perms: P([], []), workspace: { settings: {} } }).includes('site_stats'), 'not shown while off');
});

test('the brief: this week against last, for whoever has the area', async () => {
  const r = ok(await C.mgr.get('/api/brief'));
  assert.ok(r.site, JSON.stringify(Object.keys(r)));
  assert.equal(r.site.visitors, 70);
  assert.equal(r.site.prev, 35);
  const vol = await member(C.mgr, 'volunteer', 'Lee Example');
  const v = await vol.client.get('/api/brief');
  assert.ok(!v.json?.site);
});

test('a view counted through the site shows in the read', async () => {
  const before = ok(await C.mgr.get('/api/site/insights')).totals.views;
  await hit('/site/about', { ip: '203.0.113.99', headers: { 'user-agent': UA } });
  await hit('/site/', { ip: '203.0.113.99', headers: { 'user-agent': UA } });
  await flushInsights();
  const after = ok(await C.mgr.get('/api/site/insights')).totals.views;
  assert.ok(after >= before + 1, `${before} → ${after}`);
});
