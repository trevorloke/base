// Kept out of search (lib/noindex.js): at the app's own addresses every
// answer says noindex (the header on everything, the robots line in every
// page), robots.txt lets crawlers in so they see it, and there is no
// sitemap. A campaign's own website domain (SITE_HOSTS, a saved domain,
// written with a final dot or not) answers exactly as before: no header,
// its own robots.txt and sitemap.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SITE_HOSTS = 'noindex-site.test';

const { hit, ok, campaign } = await import('./site-helpers.js');
const { freshDb, fromNothing } = await import('./helpers.js');
const { forgetDomains } = await import('../ext/site/store.js');
const { ROBOTS_TAG, ROBOTS_META } = await import('../lib/noindex.js');

const SITE = 'noindex-site.test';
const SAVED = 'vote.noindex.example';
const APP_HOSTS = ['localhost', 'hq.base.win', 'imaginesurrey.base.win', 'base-hq.onrender.com', 'hq.base.win.'];
let mgr;
before(async () => {
  await fromNothing(await freshDb());
  ({ mgr } = await campaign());
  ok(await mgr.get('/api/site'));
});

const robotsLine = (html) => html.match(/<meta name="robots"[^>]*>/g) || [];

test('at the app’s addresses every kind of answer carries the noindex header', async () => {
  const { id } = ok(await mgr.action('subscription.add', { name: 'Ada Example', email: 'ada.noindex@example.org' }));
  for (const host of APP_HOSTS) {
    const reads = [
      ['/', 'the app’s page (404 without a build)'],
      ['/desk/people', 'an app address'],
      ['/api/health', 'health'],
      ['/api/version', 'an API answer'],
      ['/api/auth/me', 'a refusal'],
      ['/api/nothing-here', 'a 404'],
      ['/assets/gone.js', 'a missing build file'],
      ['/media/00000000-0000-4000-8000-000000000000', '/media'],
      ['/site-assets/site.css', '/site-assets'],
      ['/site/', 'the website’s copy'],
      ['/site/donate/', 'a redirect'],
      [`/u/${id}`, 'an unsubscribe page'],
    ];
    for (const [path, what] of reads) {
      const r = await hit(path, { host });
      assert.equal(r.headers.get('x-robots-tag'), ROBOTS_TAG, `${host} ${path}: ${what} (${r.status})`);
      // The answer keeps every header the app put on it (index.js): adding
      // the line, or the robots line to a page, never loses one.
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', `${host} ${path}: ${what} keeps nosniff`);
      assert.ok(r.headers.get('x-frame-options') || /frame-ancestors/.test(r.headers.get('content-security-policy') || ''), `${host} ${path}: ${what} keeps its framing rule`);
      assert.ok(r.headers.get('referrer-policy'), `${host} ${path}: ${what} keeps its referrer rule`);
    }
    const redirect = await hit('/site/donate/', { host });
    assert.equal(redirect.status, 301, 'the redirect is one');
    const post = await hit('/api/auth/login', { host, method: 'POST', body: { email: 'x@example.org', password: 'whatever-1234' } });
    assert.equal(post.headers.get('x-robots-tag'), ROBOTS_TAG, `${host}: a POST`);
  }
});

test('at the app’s addresses every page has the robots line once, and the website’s own choices stay', async () => {
  const { id } = ok(await mgr.action('subscription.add', { name: 'Bo Example', email: 'bo.noindex@example.org' }));
  for (const path of ['/site/', '/site/donate', `/u/${id}`]) {
    const r = await hit(path);
    assert.equal(r.status, 200, path);
    assert.equal(robotsLine(r.text).filter((m) => m === ROBOTS_META).length, 1, `${path}: the line, once`);
    assert.ok(r.text.indexOf(ROBOTS_META) < r.text.indexOf('</head>'), `${path}: in the head`);
  }
  const shell = await hit('/');
  if (shell.status === 200) assert.equal(robotsLine(shell.text).filter((m) => m === ROBOTS_META).length, 1, 'the app’s page: once');
  // The app's page has it in its source, so a build always has it.
  assert.ok(readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8').includes('<meta name="robots" content="noindex, nofollow">'));
  // A HEAD has no body to change, and still the header.
  const head = await hit('/site/', { method: 'HEAD' });
  assert.equal(head.headers.get('x-robots-tag'), ROBOTS_TAG);
});

test('robots.txt at the app’s addresses: plain text, crawlers let in to see the noindex; no sitemap', async () => {
  for (const host of APP_HOSTS) {
    const r = await hit('/robots.txt', { host });
    assert.equal(r.status, 200, host);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
    assert.equal(r.headers.get('x-robots-tag'), ROBOTS_TAG);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', 'robots.txt keeps the app’s headers');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.match(r.text, /^# Every page here carries noindex/m);
    assert.match(r.text, /^User-agent: \*$/m);
    assert.match(r.text, /^Allow: \/$/m);
    assert.doesNotMatch(r.text, /Disallow: \/$|Sitemap:/m);
    const map = await hit('/sitemap.xml', { host });
    assert.equal(map.status, 404, `${host}: no sitemap`);
    assert.equal(map.headers.get('x-robots-tag'), ROBOTS_TAG);
  }
});

test('on the campaign’s own domain the website answers as before: no header, its own robots.txt and sitemap', async () => {
  ok(await mgr.action('site.settings.save', { domains: [SAVED] }));
  forgetDomains();
  for (const host of [SITE, `${SITE}.`, SAVED]) {
    const home = await hit('/', { host });
    assert.equal(home.status, 200, host);
    assert.equal(home.headers.get('x-robots-tag'), null, `${host}: indexed`);
    assert.ok(!home.text.includes(ROBOTS_META), `${host}: no robots line of the app’s`);
    const robots = await hit('/robots.txt', { host });
    assert.equal(robots.status, 200);
    assert.equal(robots.headers.get('x-robots-tag'), null);
    assert.match(robots.text, /^Disallow: \/api\/$/m, `${host}: the site’s own robots.txt`);
    assert.match(robots.text, /^Sitemap: https?:\/\/.+\/sitemap\.xml$/m);
    assert.doesNotMatch(robots.text, /carries noindex/);
    const map = await hit('/sitemap.xml', { host });
    assert.equal(map.status, 200, `${host}: the site’s sitemap`);
    assert.equal(map.headers.get('x-robots-tag'), null);
  }
  // The app's own unsubscribe page, shared there, is no page of the
  // website: it is kept out of search there too.
  const { id } = ok(await mgr.action('subscription.add', { name: 'Cy Example', email: 'cy.noindex@example.org' }));
  for (const host of [SITE, SAVED]) {
    const unsub = await hit(`/u/${id}`, { host });
    assert.equal(unsub.status, 200, host);
    assert.equal(unsub.headers.get('x-robots-tag'), ROBOTS_TAG, host);
    assert.equal(robotsLine(unsub.text).filter((m) => m === ROBOTS_META).length, 1, `${host}: the line, once`);
  }
});

// Over a real socket, the way Node serves the app: there an answer made
// with c.json, c.text or c.html is rebuilt from how it was made when its
// body is read, and the headers set on it since were lost (Dec 5, 2026: the
// security headers on every JSON answer). The same answers, checked again.
test('served by Node, every answer keeps the app’s headers beside the noindex', async () => {
  const { serve } = await import('@hono/node-server');
  const { app } = await import('../index.js');
  const server = await new Promise((done) => { const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => done(s)); });
  try {
    const at = `http://127.0.0.1:${server.address().port}`;
    for (const path of ['/api/health', '/api/version', '/api/auth/me', '/api/nothing-here', '/u/00000000-0000-4000-8000-000000000000', '/robots.txt', '/sitemap.xml', '/assets/gone.js']) {
      const r = await fetch(`${at}${path}`);
      await r.arrayBuffer();
      assert.equal(r.headers.get('x-robots-tag'), ROBOTS_TAG, path);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', `${path} (${r.status}) keeps nosniff`);
      assert.equal(r.headers.get('x-frame-options'), 'DENY', `${path} keeps its framing rule`);
      assert.ok(r.headers.get('referrer-policy'), `${path} keeps its referrer rule`);
      assert.ok(r.headers.get('content-type'), `${path} keeps one content type`);
      assert.doesNotMatch(r.headers.get('content-type'), /,/, `${path}: one content type, not two`);
    }
  } finally {
    await new Promise((done) => server.close(done));
  }
});
