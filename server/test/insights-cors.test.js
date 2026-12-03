// Website numbers for the campaign's website hosted elsewhere
// (ext/insights/public.js): POST /insights/v1/visit, only from an allowed
// origin (BASE_WEBSITE_URL's, and the ones a manager added), answered for
// that origin alone; 404 while off; 403 for another origin with nothing
// counted; the browser's check answered; a limit per address; a size cap;
// the script served; and the settings checked before they are kept.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { flushInsights, _resetForTest } from '../ext/insights/count.js';

const { hit, ok, campaign } = await import('./site-helpers.js');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const SITE = 'https://www.example-campaign.org';
const OTHER = 'https://shop.example.net';

let C;
const keep = process.env.BASE_WEBSITE_URL;
before(async () => {
  process.env.BASE_WEBSITE_URL = SITE;
  C = await campaign();
  ok(await C.mgr.get('/api/site'));
  _resetForTest();
});
after(() => { if (keep === undefined) delete process.env.BASE_WEBSITE_URL; else process.env.BASE_WEBSITE_URL = keep; });

const visit = (body, { origin = SITE, ip = '203.0.113.20', headers = {} } = {}) => hit('/insights/v1/visit', {
  method: 'POST', ip, body: typeof body === 'string' ? body : JSON.stringify(body),
  headers: { 'content-type': 'text/plain', 'user-agent': UA, ...(origin ? { origin } : {}), ...headers },
});
const ext = async () => (await C.db.query(
  "select dim, key, sum(views)::int as views, sum(visitors)::int as visitors, sum(conversions)::int as conversions, sum(amount_cents)::int as amount_cents from site_stats_daily where workspace_id = $1 and site_key = 'ext' group by dim, key order by dim, key", [C.ws],
)).rows;

test('off (as shipped): 404, nothing counted', async () => {
  const r = await visit({ e: 'view', path: '/' });
  assert.equal(r.status, 404);
  await flushInsights();
  assert.deepEqual(await ext(), []);
});

test('on: the website’s own origin is answered for itself alone, and the view counted', async () => {
  ok(await C.mgr.action('workspace.insights', { on: true }));
  const pre = await hit('/insights/v1/visit', { method: 'OPTIONS', headers: { origin: SITE, 'access-control-request-method': 'POST' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), SITE);
  assert.match(pre.headers.get('vary') || '', /Origin/);
  const r = await visit({ e: 'view', path: '/news/our-plan?email=a@b.c', ref: 'https://www.reddit.com/r/x', q: '?utm_source=reddit&utm_campaign=launch' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), SITE);
  assert.match(r.headers.get('vary') || '', /Origin/);
  assert.equal(r.headers.get('access-control-allow-credentials'), null);
  assert.equal(r.headers.get('set-cookie'), null);
  await flushInsights();
  const rows = await ext();
  const one = (dim, key) => rows.find((x) => x.dim === dim && x.key === key);
  assert.equal(one('total', '').views, 1);
  assert.equal(one('page', '/news/our-plan').views, 1);
  assert.equal(one('referrer', 'reddit.com').visitors, 1);
  assert.equal(one('source', 'reddit').visitors, 1);
  assert.equal(one('campaign', 'launch').visitors, 1);
  assert.ok(!JSON.stringify(rows).includes('email'));
});

test('another origin: 403 and nothing counted; no origin at all the same', async () => {
  await flushInsights();
  const was = await ext();
  const r = await visit({ e: 'view', path: '/' }, { origin: OTHER });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal((await visit({ e: 'view', path: '/' }, { origin: null })).status, 403);
  const pre = await hit('/insights/v1/visit', { method: 'OPTIONS', headers: { origin: OTHER } });
  assert.equal(pre.status, 403);
  await flushInsights();
  assert.deepEqual(await ext(), was);
});

test('a manager adds an origin (https only, at most 5), and it is allowed', async () => {
  assert.equal((await C.mgr.action('site.insights.save', { origins: ['http://shop.example.net'] })).status, 400);
  assert.equal((await C.mgr.action('site.insights.save', { origins: ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example', 'https://f.example'] })).status, 400);
  ok(await C.mgr.action('site.insights.save', { origins: [`${OTHER}/some/path`] }));
  const r = await visit({ e: 'view', path: '/shop' }, { origin: OTHER });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), OTHER);
});

test('a conversion: only the kinds it knows; reported apart, never as money or as a form sent here', async () => {
  const before = ok(await C.mgr.get('/api/site/insights'));
  assert.equal((await visit({ e: 'convert', kind: 'donate', amount_cents: 9_999_999 })).status, 204);
  assert.equal((await visit({ e: 'convert', kind: 'signup' })).status, 204);
  assert.equal((await visit({ e: 'convert', kind: 'anything' })).status, 400);
  await flushInsights();
  const rows = await ext();
  assert.deepEqual(rows.filter((x) => x.dim === 'conv').map((x) => [x.key, x.conversions, x.amount_cents]), [['donate', 1, 0], ['signup', 1, 0]], 'an amount it reports is never kept');
  const read = ok(await C.mgr.get('/api/site/insights?site=ext'));
  assert.equal(read.totals.conversions, 0, 'not a form sent through base.win');
  assert.equal(read.totals.reported, 2, 'counted apart, as reported by that website');
  assert.equal(read.totals.raised_cents, 0, 'never in the money given');
  assert.ok(read.conversions.every((c) => !c.kind.startsWith('ext:') || (c.reported === true && !('amount_cents' in c))));
  const all = ok(await C.mgr.get('/api/site/insights'));
  assert.equal(all.totals.raised_cents, before.totals.raised_cents);
  assert.equal(all.totals.conversions, before.totals.conversions);
  assert.ok(read.sites.some((s) => s.key === 'ext'));
});

test('conversions from one address: a low cap a minute and a day', async () => {
  const ip = '198.51.100.90';
  const sent = [];
  for (let i = 0; i < 12; i += 1) sent.push((await visit({ e: 'convert', kind: 'signup' }, { ip })).status);
  assert.ok(sent.slice(0, 5).every((s) => s === 204), sent.join());
  assert.equal(sent.at(-1), 429, 'past a handful a minute');
});

test('Do Not Track, GPC and bots: 204, nothing counted; a bad body 400; past 2 KB 413; its admin pages skipped', async () => {
  await flushInsights();
  const was = await ext();
  assert.equal((await visit({ e: 'view', path: '/' }, { headers: { dnt: '1' } })).status, 204);
  assert.equal((await visit({ e: 'view', path: '/' }, { headers: { 'sec-gpc': '1' } })).status, 204);
  assert.equal((await visit({ e: 'view', path: '/' }, { headers: { 'user-agent': 'python-requests/2.31' } })).status, 204);
  assert.equal((await visit({ e: 'view', path: '/admin/people' })).status, 204);
  assert.equal((await visit('not json')).status, 400);
  assert.equal((await visit({ e: 'view', path: '//evil.example' })).status, 400);
  assert.equal((await visit({ e: 'view', path: `/${'x'.repeat(3000)}` })).status, 413);
  await flushInsights();
  assert.deepEqual(await ext(), was);
});

test('one address, past 120 a minute: 429', async () => {
  let last = 0;
  for (let i = 0; i < 125; i += 1) last = (await visit({ e: 'view', path: '/' }, { ip: '198.51.100.77', headers: { dnt: '1' } })).status;
  assert.equal(last, 429);
});

test('the script is served, and the tags’ ids are checked before they are kept', async () => {
  const s = await hit('/site-assets/insights.js');
  assert.equal(s.status, 200);
  assert.match(s.headers.get('content-type'), /javascript/);
  assert.match(s.text, /\/insights\/v1\/visit/);
  assert.equal((await C.mgr.action('site.insights.save', { ga4: 'UA-12345-1' })).status, 400);
  assert.equal((await C.mgr.action('site.insights.save', { gtm: 'GTM-<b>' })).status, 400);
  assert.equal((await C.mgr.action('site.insights.save', { meta_pixel: '12ab' })).status, 400);
  const r = ok(await C.mgr.action('site.insights.save', { ga4: 'g-abc1234', meta_pixel: '1234567890', weekly_email: true }));
  assert.equal(r.result?.ga4 ?? r.ga4, 'G-ABC1234');
});
