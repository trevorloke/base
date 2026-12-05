// Kept out of search, before the saved website domains have ever loaded
// (lib/noindex.js): a database that stalls just after a start must not put
// noindex on a campaign's own domain. Only a host that is surely the app's
// gets it then. Its own process: the domains must never have loaded.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

// A database that takes the connection and never answers.
const held = [];
const stall = net.createServer((s) => held.push(s));
await new Promise((r) => stall.listen(0, '127.0.0.1', r));
process.env.DATABASE_URL = `postgres://u:p@127.0.0.1:${stall.address().port}/stalled`;
process.env.PG_CONNECT_TIMEOUT_MS = '3000';
delete process.env.SITE_HOSTS;

const { Hono } = await import('hono');
const { keepOutOfSearch, ROBOTS_TAG } = await import('../lib/noindex.js');
const { domainsKnown } = await import('../ext/site/store.js');

let seen;
const app = new Hono();
app.use('*', keepOutOfSearch);
app.get('*', (c) => { seen = c.get('siteAt'); return c.html('<!doctype html><html><head><title>x</title></head><body>page</body></html>'); });

before(() => assert.equal(domainsKnown(), false));
after(async () => {
  for (const s of held) s.destroy();
  await new Promise((r) => stall.close(r));
});

test('a host that may be a saved website domain gets no noindex while the domains are unknown', async () => {
  const t = Date.now();
  const r = await app.request('http://vote.stalled.example/');
  assert.ok(Date.now() - t < 2900, 'the 2 s wait, not the database’s');
  assert.equal(domainsKnown(), false);
  assert.equal(r.headers.get('x-robots-tag'), null);
  assert.ok(!(await r.text()).includes('name="robots"'));
  assert.equal(seen, null, 'the answer is kept for the site gate');
  const robots = await app.request('http://vote.stalled.example/robots.txt');
  assert.doesNotMatch(await robots.text(), /carries noindex/);
});

test('a host that is surely the app’s still gets noindex then', async () => {
  for (const host of ['hq.base.win', 'imaginesurrey.base.win', 'base-hq.onrender.com']) {
    const r = await app.request(`http://${host}/`);
    assert.equal(r.headers.get('x-robots-tag'), ROBOTS_TAG, host);
    assert.ok((await r.text()).includes('<meta name="robots" content="noindex, nofollow">'), host);
  }
});
