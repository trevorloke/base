// The front door: each client's paths go to that client's server, as they
// came; the client's name alone opens their public website; an old /web
// link opens the desk's Website area; an unknown client and a server that
// isn't answering each get a plain page; cookies, bodies and redirects pass
// through untouched; the visitor's address goes up with the door's key
// (BASE_DOOR_KEY), so the server can tell visitors apart.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { request } from 'node:http';
import { handler, readClients, route, subdomainRedirect, RESERVED } from './door.mjs';

const seen = [];
const upstream = (name) => createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    seen.push({
      name, method: req.method, url: req.url, body, fwdHost: req.headers['x-forwarded-host'], cookie: req.headers.cookie || '',
      clientIp: req.headers['x-base-client-ip'], doorKey: req.headers['x-base-door'],
    });
    if (req.url.endsWith('/login-now')) {
      res.writeHead(302, { location: '/imaginesurrey/desk/', 'set-cookie': ['sid=abc; Path=/imaginesurrey; HttpOnly', 'pref=1; Path=/imaginesurrey'] });
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name, url: req.url }));
  });
});
let server, door, base, clients;
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

before(async () => {
  server = upstream('server');
  const s = await listen(server);
  clients = readClients(JSON.stringify({
    imaginesurrey: { name: 'Imagine Surrey', server: s },
    gone: { name: 'Gone Campaign', server: 'http://127.0.0.1:9' },
    older: { name: 'Older Config', ground: s, web: { redirect: 'https://site.example.org/admin' } },
  }));
  door = createServer(handler(clients, { doorKey: '' }));
  base = await listen(door);
});
after(() => { for (const s of [server, door]) s.close(); });

const get = (path, init = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init });

test('the client list: names and origins checked, a server required; older entries still read', () => {
  assert.throws(() => readClients('{"Bad Name!": {"server": "https://x.example"}}'), /usable name/);
  assert.throws(() => readClients('{"a": {"server": "https://x.example/path"}}'), /origin/);
  assert.throws(() => readClients('{"a": {"name": "No Server"}}'), /needs a server/);
  assert.throws(() => readClients('not json'), /not JSON/);
  assert.deepEqual(readClients('{"a": {"server": "https://g.example/"}}').get('a'), { name: 'a', origin: 'https://g.example' });
  // A config from before: "ground" is the server; "web" and "air" are ignored.
  assert.deepEqual(readClients('{"a": {"ground": "https://g.example", "web": "https://w.example", "air": "https://a.example"}}').get('a'),
    { name: 'a', origin: 'https://g.example' });
});

test('routes: the name alone is the website; site, field, desk, api and the rest go to the server', () => {
  const c = readClients('{"x": {"server": "https://g.example"}}');
  assert.deepEqual(route(c, '/x'), { redirect: '/x/site/' });
  assert.deepEqual(route(c, '/x/'), { redirect: '/x/site/' });
  assert.deepEqual(route(c, '/X'), { redirect: '/x/site/' });
  for (const p of ['/x/site/', '/x/site/news/hello', '/x/field/map', '/x/desk/people', '/x/api/health', '/x/webinar']) {
    assert.equal(route(c, p).upstream, 'https://g.example', p);
  }
  assert.deepEqual(route(c, '/X/desk'), { redirect: '/x/desk' });
  // No more Web: its back office is the desk's Website area.
  assert.deepEqual(route(c, '/x/web'), { redirect: '/x/desk/website' });
  assert.deepEqual(route(c, '/x/web/admin/pages'), { redirect: '/x/desk/website' });
  assert.equal(route(c, '/x/air/queue').upstream, 'https://g.example', 'an old /air link is the server’s (it opens the app)');
  assert.equal(route(c, '/nobody/field'), null);
});

test('a request goes to the client’s server with its path as it came', async () => {
  const r = await get('/imaginesurrey/field/map?turf=1');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { name: 'server', url: '/imaginesurrey/field/map?turf=1' });
  const site = await get('/imaginesurrey/site/news');
  assert.deepEqual(await site.json(), { name: 'server', url: '/imaginesurrey/site/news' });
  assert.equal(seen.at(-1).fwdHost, new URL(base).host, 'the server is told the address people used');
  const older = await get('/older/desk/');
  assert.deepEqual(await older.json(), { name: 'server', url: '/older/desk/' });
});

test('the client’s name alone opens their public website', async () => {
  const r = await get('/imaginesurrey?from=poster');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/imaginesurrey/site/?from=poster');
  const w = await get('/older/web/people?x=1');
  assert.equal(w.status, 302);
  assert.equal(w.headers.get('location'), '/older/desk/website?x=1', 'an old Web link: the desk’s Website area');
});

test('a sign-in: the body goes up, the cookies and the redirect come back untouched', async () => {
  const r = await get('/imaginesurrey/api/auth/login-now', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'old=1' }, body: '{"email":"a@example.org"}' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/imaginesurrey/desk/');
  assert.deepEqual(r.headers.getSetCookie(), ['sid=abc; Path=/imaginesurrey; HttpOnly', 'pref=1; Path=/imaginesurrey']);
  const s = seen.at(-1);
  assert.deepEqual([s.method, s.body, s.cookie], ['POST', '{"email":"a@example.org"}', 'old=1']);
});

test('the visitor’s address goes up with the door’s key; what a visitor wrote in those headers never does', async () => {
  const KEY = 'a-long-random-door-key-0123456789abcdef';
  const keyed = createServer(handler(clients, { doorKey: KEY }));
  const kbase = await listen(keyed);
  try {
    // The edge in front of the door appended the visitor's address (the
    // last entry); what the visitor wrote further left, and their own
    // x-base-* headers, are not theirs to say.
    await fetch(`${kbase}/imaginesurrey/api/auth/login`, {
      method: 'POST', body: '{}',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '6.6.6.6, 198.51.100.7', 'x-base-client-ip': '6.6.6.6', 'x-base-door': 'a-guess' },
    });
    let s = seen.at(-1);
    assert.deepEqual([s.url, s.clientIp, s.doorKey], ['/imaginesurrey/api/auth/login', '198.51.100.7', KEY]);
    // Nothing in front of the door: whoever connected.
    await fetch(`${kbase}/imaginesurrey/field/`);
    s = seen.at(-1);
    assert.deepEqual([s.clientIp, s.doorKey], ['127.0.0.1', KEY]);
  } finally {
    keyed.close();
  }
  // A door with no key says nothing — and passes on nothing a visitor wrote.
  await get('/imaginesurrey/field/', { headers: { 'x-base-client-ip': '6.6.6.6', 'x-base-door': 'a-guess' } });
  const s = seen.at(-1);
  assert.deepEqual([s.url, s.clientIp, s.doorKey], ['/imaginesurrey/field/', undefined, undefined]);
});

test('nobody at that name, a server not answering: a plain page each, saying base.win', async () => {
  const none = await get('/nobody/field/');
  assert.equal(none.status, 404);
  const noneText = await none.text();
  assert.match(noneText, /no campaign at this address on base\.win/);
  const down = await get('/gone/field/');
  assert.equal(down.status, 502);
  assert.match(await down.text(), /Gone Campaign isn’t answering on base\.win/);
  const home = await get('/');
  assert.equal(home.status, 200);
  const homeText = await home.text();
  assert.match(homeText, /<title>base\.win<\/title>/);
  assert.match(homeText, /Coming soon/);
  assert.doesNotMatch(homeText, /imaginesurrey/i, 'the home page lists no campaigns');
  for (const t of [noneText, homeText]) assert.doesNotMatch(t, /\bGround\b|\bAir\b|Base Web/, 'one name: base.win');
  assert.equal((await (await get('/healthz')).json()).ok, true);
});

// <client>.base.win: a short address that sends people on to base.win/<client>.
const withHost = (host, path, method = 'GET', body) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const req = request({ host: u.hostname, port: u.port, path, method, headers: { host } }, (res) => {
    let text = '';
    res.on('data', (d) => { text += d; });
    res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, cache: res.headers['cache-control'], text }));
  });
  req.on('error', reject);
  if (body) req.write(body);
  req.end();
});

test('<client>.base.win sends people on to base.win/<client>, path and query kept', async () => {
  const before = seen.length;
  for (const [host, path, to] of [
    ['imaginesurrey.base.win', '/', 'https://base.win/imaginesurrey/'],
    ['imaginesurrey.base.win', '/desk', 'https://base.win/imaginesurrey/desk'],
    ['imaginesurrey.base.win', '/field/?turf=3', 'https://base.win/imaginesurrey/field/?turf=3'],
    ['ImagineSurrey.Base.Win:443', '/desk/', 'https://base.win/imaginesurrey/desk/'],
    ['imaginesurrey.base.win.', '/site/', 'https://base.win/imaginesurrey/site/'],
    // An old link that already names the client: not named twice.
    ['imaginesurrey.base.win', '/imaginesurrey/desk', 'https://base.win/imaginesurrey/desk'],
    ['imaginesurrey.base.win', '/imaginesurrey', 'https://base.win/imaginesurrey'],
  ]) {
    const r = await withHost(host, path);
    assert.equal(r.status, 302, `${host}${path}`);
    assert.equal(r.location, to, `${host}${path}`);
    assert.equal(r.cache, 'no-store');
  }
  // The door's own health check answers on any address it is reached at.
  const health = await withHost('imaginesurrey.base.win', '/healthz');
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.text).service, 'base-door');
  // A form sent to the short address keeps its method and body.
  const post = await withHost('imaginesurrey.base.win', '/api/auth/login', 'POST', '{"a":1}');
  assert.deepEqual([post.status, post.location], [307, 'https://base.win/imaginesurrey/api/auth/login']);
  // None of it reached the client's server: the door only sends people on.
  assert.equal(seen.length, before);
});

test('only the door\'s own domain and a client it knows: anything else is as before', async () => {
  // A name the door doesn't know: the plain page, never a redirect.
  const none = await withHost('nobody.base.win', '/desk');
  assert.equal(none.status, 404);
  // Somebody else's domain, or one merely ending in base.win: no redirect anywhere.
  for (const host of ['imaginesurrey.evil.example', 'imaginesurrey.notbase.win', 'imaginesurrey.base.win.evil.example', 'x.imaginesurrey.base.win']) {
    const r = await withHost(host, '/desk');
    assert.notEqual(r.status, 302, host);
    assert.notEqual(r.status, 307, host);
  }
  // base.win itself is the home page, and its paths route as they always have.
  const home = await withHost('base.win', '/');
  assert.equal(home.status, 200);
  const site = await withHost('base.win', '/imaginesurrey');
  assert.deepEqual([site.status, site.location], [302, '/imaginesurrey/site/']);
  // Render's own address for the door still routes by path.
  const own = await withHost('base-door.onrender.com', '/imaginesurrey/field/');
  assert.equal(own.status, 200);
  // Another apex when BASE_APEX says so (a staging door, say).
  const c = readClients('{"x": {"server": "https://g.example"}}');
  assert.equal(subdomainRedirect(c, 'x.door.example', '/desk', '', 'door.example'), 'https://door.example/x/desk');
  assert.equal(subdomainRedirect(c, 'x.base.win', '/desk', '', 'door.example'), null);
  assert.equal(subdomainRedirect(c, '', '/desk', ''), null);
});

test('names kept for base.win can’t be a client; ops.base.win is never sent anywhere', async () => {
  for (const name of RESERVED) {
    assert.throws(() => readClients(JSON.stringify({ [name]: { server: 'https://g.example' } })), /kept for base\.win/, name);
    assert.throws(() => readClients(JSON.stringify({ [name.toUpperCase()]: { server: 'https://g.example' } })), /kept for base\.win/, name);
  }
  // Even a list made some other way: the control centre's address gets no redirect.
  const forced = new Map([['ops', { name: 'x', origin: 'https://g.example' }]]);
  assert.equal(subdomainRedirect(forced, 'ops.base.win', '/', ''), null);
  const r = await withHost('ops.base.win', '/');
  assert.notEqual(r.status, 302);
  assert.notEqual(r.status, 307);
  // Staging's own address and the demo's are base.win's, never a client's.
  assert.ok(RESERVED.includes('staging'));
  assert.ok(RESERVED.includes('demo'));
  // So is base.win HQ's (hq.base.win). The control centre's test checks its
  // list matches this one; the door's test imports nothing from the control
  // centre, so it runs with no packages installed.
  assert.ok(RESERVED.includes('hq'));
  // And the words of base.win's own sign-up (base.win/start) and its ready
  // servers: never a client's name.
  for (const name of ['signup', 'pool', 'start', 'ready']) assert.ok(RESERVED.includes(name), name);
});

// A stream held open through the door (election day's live list,
// /api/voted/live): when the browser goes away the door stops asking the
// client's server too, so the server isn't left writing to nobody.
test('the browser goes away: the door ends its request to the client’s server', async () => {
  const opened = []; // one per request the server got: { url, closed: Promise }
  const streaming = createServer((req, res) => {
    let tick = null;
    const closed = new Promise((ok) => res.on('close', () => { clearInterval(tick); ok(true); }));
    opened.push({ url: req.url, closed });
    if (req.url.endsWith('/slow')) return; // an answer that never starts
    if (!req.url.endsWith('/live')) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('whole'); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write('data: hello\n\n');
    tick = setInterval(() => res.write(': still here\n\n'), 20);
  });
  const s = await listen(streaming);
  const live = createServer(handler(readClients(JSON.stringify({ imaginesurrey: { name: 'Imagine Surrey', server: s } })), { doorKey: '' }));
  const lbase = await listen(live);
  const within = (p, ms) => Promise.race([p, new Promise((ok) => { setTimeout(() => ok(false), ms).unref(); })]);
  try {
    // A stream that has begun: the browser reads the first words, then leaves.
    const first = await new Promise((ok, no) => {
      const req = request(`${lbase}/imaginesurrey/api/voted/live`, (res) => {
        res.once('data', (d) => { req.destroy(); ok({ status: res.statusCode, type: res.headers['content-type'], text: String(d) }); });
      });
      req.on('error', no);
      req.end();
    });
    assert.equal(first.status, 200);
    assert.equal(first.type, 'text/event-stream');
    assert.match(first.text, /^data: hello/);
    assert.equal(opened[0].url, '/imaginesurrey/api/voted/live');
    assert.equal(await within(opened[0].closed, 3000), true, 'the server’s stream is closed once the browser has left');

    // An answer that hasn't begun: the browser gives up waiting.
    const waiting = request(`${lbase}/imaginesurrey/api/slow`);
    waiting.on('error', () => {});
    waiting.end();
    for (let i = 0; i < 100 && opened.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(opened[1]?.url, '/imaginesurrey/api/slow');
    waiting.destroy();
    assert.equal(await within(opened[1].closed, 3000), true, 'and a request still waiting for its answer is dropped too');

    // An answer read to its end is as before.
    const whole = await fetch(`${lbase}/imaginesurrey/site/`);
    assert.equal(whole.status, 200);
    assert.equal(await whole.text(), 'whole');
  } finally {
    for (const one of [live, streaming]) { one.closeAllConnections(); one.close(); }
  }
});
