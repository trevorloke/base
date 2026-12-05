// Kept out of search: every answer of the control centre, on its own host
// and on any other (its .onrender.com name), says noindex; every page has
// the robots line; robots.txt is plain text that lets crawlers in so they
// see it, on any host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, browser, HOST } from './helpers.mjs';

const { app } = await freshApp();
const TAG = 'noindex, nofollow, noarchive';

test('every answer carries the noindex header, on any host', async () => {
  const b = browser(app);
  for (const host of [HOST, 'base-platform.onrender.com']) {
    for (const path of ['/healthz', '/app.css', '/signin', '/', '/log', '/nope', '/robots.txt']) {
      const res = await b.get(path, { host });
      assert.equal(res.headers.get('x-robots-tag'), TAG, `${host} ${path} (${res.status})`);
    }
  }
  const post = await b.post('/signin', { email: 'x' }, { headers: { origin: 'https://evil.example' } });
  assert.equal(post.status, 403);
  assert.equal(post.headers.get('x-robots-tag'), TAG, 'a refusal too');
});

test('the pages carry the robots line', async () => {
  const b = browser(app);
  const page = await (await b.get('/signin')).text();
  assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
});

test('robots.txt: plain text on any host, crawlers let in to see the noindex, no sitemap', async () => {
  const b = browser(app);
  for (const host of [HOST, 'base-platform.onrender.com']) {
    const res = await b.get('/robots.txt', { host });
    assert.equal(res.status, 200, host);
    assert.match(res.headers.get('content-type'), /^text\/plain/);
    const text = await res.text();
    assert.match(text, /^# Every page here carries noindex/m);
    assert.match(text, /^User-agent: \*\nAllow: \/\n$/m);
    assert.doesNotMatch(text, /Disallow|Sitemap/);
  }
});
