// Website numbers (ext/insights): what a page base.win serves counts, and
// what never does. Off until a manager turns it on; then a GET of a page a
// person opened is a view, the first of the day a visitor (by a mark made
// from the day's salt, never kept with them); Do Not Track, Global Privacy
// Control, bots, prefetches, previews, a page that is one person's, a 404,
// staging and the demo are not counted. Only the page's address under the
// site (no query) and the referrer's host are kept; never an address, a
// browser or a mark in the numbers.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { isBot, optedOut, isNavigation, deviceOf, refHost, utmOf, langOf, countryOf, pageKey, cleanOrigin } from '../ext/insights/rules.js';
import { flushInsights, _resetForTest } from '../ext/insights/count.js';

const { hit, ok, campaign, member } = await import('./site-helpers.js');

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

let C;
before(async () => {
  C = await campaign();
  ok(await C.mgr.get('/api/site'));
  _resetForTest();
});

const stats = async (dim = null) => (await C.db.query(
  `select dim, key, sum(views)::int as views, sum(visitors)::int as visitors, sum(starts)::int as starts from site_stats_daily
    where workspace_id = $1 and ($2::text is null or dim = $2) group by dim, key order by dim, key`, [C.ws, dim],
)).rows;
const total = async () => (await stats('total'))[0] || { views: 0, visitors: 0 };
const view = (path = '/site/', headers = {}, ip = '203.0.113.7') => hit(path, { ip, headers: { 'user-agent': UA, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', ...headers } });

test('the rules, one by one', () => {
  assert.equal(isBot(''), true);
  assert.equal(isBot('curl/8.1'), true);
  assert.equal(isBot('Mozilla/5.0 (compatible; Googlebot/2.1)'), true);
  assert.equal(isBot('Mozilla/5.0 HeadlessChrome/120'), true);
  assert.equal(isBot(UA), false);
  const h = (o) => (k) => o[k];
  assert.equal(optedOut(h({ dnt: '1' })), true);
  assert.equal(optedOut(h({ 'sec-gpc': '1' })), true);
  assert.equal(optedOut(h({})), false);
  assert.equal(isNavigation(h({ 'sec-purpose': 'prefetch' })), false);
  assert.equal(isNavigation(h({ 'sec-fetch-mode': 'no-cors' })), false);
  assert.equal(isNavigation(h({ 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' })), false);
  assert.equal(isNavigation(h({ 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })), true);
  assert.equal(isNavigation(h({})), true, 'a browser that says nothing is taken at its word');
  assert.equal(deviceOf(PHONE), 'phone');
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)'), 'tablet');
  assert.equal(deviceOf(UA), 'desktop');
  assert.equal(refHost('https://www.facebook.com/some/post?id=9'), 'facebook.com');
  assert.equal(refHost('https://example.org/x', ['example.org']), null, 'its own host is no referral');
  assert.equal(refHost('javascript:alert(1)'), null);
  assert.equal(refHost(''), null);
  assert.deepEqual(utmOf(new URLSearchParams('utm_source=Flyer&utm_medium=print&utm_campaign=fall-2026')), { source: 'flyer', medium: 'print', campaign: 'fall-2026' });
  assert.deepEqual(utmOf(new URLSearchParams('utm_source=%3Cb%3E')), { source: null, medium: null, campaign: null });
  assert.equal(langOf('en-CA,en;q=0.9'), 'en-CA');
  assert.equal(langOf('pa'), 'pa');
  assert.equal(langOf('zh-Hant-TW,zh;q=0.8'), 'zh-TW');
  assert.equal(langOf(''), '?');
  assert.equal(countryOf(h({ 'cf-ipcountry': 'ca' })), 'CA');
  assert.equal(countryOf(h({ 'cf-ipcountry': 'XX' })), null);
  assert.equal(countryOf(h({})), null);
  assert.equal(pageKey('/about?email=a@b.c#x'), '/about');
  assert.equal(pageKey('//evil.example'), null);
  assert.equal(cleanOrigin('https://Example.org/path'), 'https://example.org');
  assert.equal(cleanOrigin('http://example.org'), null);
  assert.equal(cleanOrigin('http://localhost:3000'), 'http://localhost:3000');
});

test('off (as shipped): nothing is counted and the page is as it was', async () => {
  const r = await view();
  assert.equal(r.status, 200);
  assert.ok(!/data-insights/.test(r.text));
  assert.ok(!/site-tags/.test(r.text));
  await flushInsights();
  assert.deepEqual(await stats(), []);
});

test('only a manager turns it on', async () => {
  const staff = await member(C.mgr, 'staff');
  const r = await staff.client.action('workspace.insights', { on: true });
  assert.equal(r.status, 403);
  ok(await C.mgr.action('workspace.insights', { on: true }));
});

test('on: a view, a visitor; the same visitor again the same day is a view only', async () => {
  const r = await view('/site/?utm_source=Flyer&utm_medium=print&email=someone@example.org', { referer: 'https://www.facebook.com/a/b?c=d', 'accept-language': 'en-CA,en;q=0.9' });
  assert.equal(r.status, 200);
  assert.match(r.text, /<html [^>]*data-insights=""/);
  await view('/site/', {}, '203.0.113.7');
  await flushInsights();
  const t = await total();
  assert.equal(t.views, 2);
  assert.equal(t.visitors, 1);
  const all = await stats();
  const one = (dim, key) => all.find((x) => x.dim === dim && x.key === key);
  assert.equal(one('page', '/').views, 2);
  assert.equal(one('page', '/').visitors, 1);
  assert.equal(one('referrer', 'facebook.com').visitors, 1);
  assert.equal(one('source', 'flyer').visitors, 1);
  assert.equal(one('medium', 'print').visitors, 1);
  assert.equal(one('device', 'desktop').visitors, 1);
  assert.equal(one('lang', 'en-CA').visitors, 1);
  // The query is never kept, nor anything about the visitor.
  const raw = JSON.stringify((await C.db.query('select * from site_stats_daily where workspace_id = $1', [C.ws])).rows);
  assert.ok(!/someone|example\.org|203\.0\.113|Mozilla|email/.test(raw), raw);
  const marks = (await C.db.query('select hash from site_visit_seen where workspace_id = $1', [C.ws])).rows.map((x) => x.hash);
  assert.ok(marks.length >= 1 && marks.every((m) => /^[0-9a-f]{32}$/.test(m)));
  assert.ok(!marks.some((m) => raw.includes(m)), 'no mark in the numbers');
  // Another address is another visitor.
  await view('/site/', { 'user-agent': PHONE }, '198.51.100.9');
  await flushInsights();
  assert.equal((await total()).visitors, 2);
});

test('never counted: Do Not Track, GPC, a bot, a prefetch, a fetch, a 404, a preview, one person’s page, staging and the demo', async () => {
  await flushInsights();
  const was = await total();
  await view('/site/', { dnt: '1' }, '192.0.2.1');
  await view('/site/', { 'sec-gpc': '1' }, '192.0.2.2');
  await view('/site/', { 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0)' }, '192.0.2.3');
  await view('/site/', { 'sec-purpose': 'prefetch' }, '192.0.2.4');
  await view('/site/', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' }, '192.0.2.5');
  const nf = await view('/site/no-such-page-here', {}, '192.0.2.6');
  assert.equal(nf.status, 404);
  await view('/site/r/ABCDEFGH', {}, '192.0.2.7');
  await view('/site/preferences', {}, '192.0.2.8');
  const head = await hit('/site/', { method: 'HEAD', ip: '192.0.2.9', headers: { 'user-agent': UA } });
  assert.ok(head.status === 200 || head.status === 404);
  for (const env of ['staging', 'demo']) {
    const keep = process.env.BASE_ENV;
    process.env.BASE_ENV = env;
    try { await view('/site/', {}, `192.0.2.${env === 'staging' ? 10 : 11}`); } finally {
      if (keep === undefined) delete process.env.BASE_ENV; else process.env.BASE_ENV = keep;
    }
  }
  await flushInsights();
  assert.deepEqual(await total(), was);
  assert.ok(!(await stats('page')).some((x) => /no-such|\/r\/|preferences/.test(x.key)));
});

test('a form started: once per beacon, only for a page of this campaign, 204 always', async () => {
  const page = (await C.db.query("select id from site_pages where workspace_id = $1 and slug = 'home' and site_id is null", [C.ws])).rows[0];
  const send = (body, headers = {}) => hit('/site/api/v', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'text/plain', 'user-agent': UA, ...headers } });
  const r = await send({ e: 'start', page_id: page.id, module_id: 'nl0001', kind: 'newsletter' });
  assert.equal(r.status, 204);
  assert.equal((await send({ e: 'start', page_id: '00000000-0000-4000-8000-000000000000', module_id: 'nl0001', kind: 'newsletter' })).status, 204);
  assert.equal((await send({ e: 'start', page_id: page.id, module_id: 'nl0001', kind: 'not-a-kind' })).status, 204);
  assert.equal((await send({ e: 'start', page_id: page.id, module_id: 'nl0001', kind: 'newsletter' }, { dnt: '1' })).status, 204);
  assert.equal((await send({ e: 'start', page_id: page.id, module_id: 'nl0001', kind: 'newsletter' }, { 'sec-fetch-site': 'cross-site' })).status, 204);
  await flushInsights();
  const forms = await stats('form');
  assert.deepEqual(forms.map((x) => [x.key, x.starts]), [[`${page.id}:nl0001:newsletter`, 1]]);
});

test('turned off: nothing more is counted, and the day’s marks and salts go at once', async () => {
  ok(await C.mgr.action('workspace.insights', { on: false }));
  const was = await total();
  await view('/site/', {}, '192.0.2.50');
  await flushInsights();
  assert.deepEqual(await total(), was, 'the numbers stay');
  assert.equal((await C.db.query('select count(*)::int as n from site_visit_seen where workspace_id = $1', [C.ws])).rows[0].n, 0);
  assert.equal((await C.db.query('select count(*)::int as n from site_visit_salts where workspace_id = $1', [C.ws])).rows[0].n, 0);
});

test('the export carries the numbers and never the marks or the salts', async () => {
  const r = ok(await C.mgr.get('/api/export'));
  const tables = Object.keys(r.tables || r);
  assert.ok(JSON.stringify(tables).includes('site_stats_daily'), JSON.stringify(tables).slice(0, 300));
  assert.ok(!JSON.stringify(tables).includes('site_visit_seen'));
  assert.ok(!JSON.stringify(tables).includes('site_visit_salts'));
});
