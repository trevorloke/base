// Google Analytics on base.win's own CRM (server/lib/ga.js, web/src/ga.js,
// ext/ga) — and on no other server. The same app runs every client's
// campaign, whose screens hold voters and supporters: unset, the app's page
// is exactly as before, its policy too, and nothing reaches Google. Set on
// hq: the tag high in the page, Consent Mode's "all denied" before anything
// else, addresses cleaned of ids, searches and tokens, a user id that is
// never an email, and server events that never wait long or say the secret.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Hono } from 'hono';
import { freshDb, Client, makeFirst } from './helpers.js';
import { app } from '../index.js';
import { brandPages, forgetBrand } from '../lib/brand.js';
import { GA_HOSTS, clientIdOf, gaCsp, gaHtml, gaId, gaPath, mpForUser, mpSend, mpSettings } from '../lib/ga.js';
import { bootNotes } from '../index.js';

const ID = 'G-8MMHXZZ7DT';
const SECRET = 'mp-secret-do-not-log-4f2a';
const ENV = ['APP_GA_ID', 'GA_API_SECRET', 'GA_DEBUG', 'BASE_ENV', 'BASE_BRAND'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const setEnv = (v) => { for (const k of ENV) { if (v[k] === undefined) delete process.env[k]; else process.env[k] = v[k]; } };
after(() => setEnv(saved));

const INDEX = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
const GOOGLE = /googletagmanager|google-analytics|gtag|__bwGa|bw-ga|G-[A-Z0-9]{6}/;

let db;
let mgr;
before(async () => {
  setEnv({});
  db = await freshDb();
  mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: 'GA Check', jurisdiction: 'bc-municipal' })).json.workspace.id;
  await makeFirst(db, ws);
});

// The static side of server/index.js: the page as it comes off disk, through
// brandPages; one address that set a policy of its own (as a site page may).
const POLICY = "default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:";
const pages = () => {
  const a = new Hono();
  a.use('*', brandPages);
  a.get('/', (c) => c.body(INDEX, 200, { 'content-type': 'text/html; charset=utf-8' }));
  a.get('/admin/people/:id', (c) => c.body(INDEX, 200, { 'content-type': 'text/html; charset=utf-8', 'Content-Security-Policy': POLICY }));
  a.get('/u/x', (c) => c.html('<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body>An unsubscribe page</body></html>'));
  return a;
};
const page = async (path = '/') => {
  forgetBrand();
  const res = await pages().request(path);
  return { html: await res.text(), csp: res.headers.get('Content-Security-Policy') };
};

test('off by default: unset, or anything but a tag id, and the page and its policy are exactly as before', async () => {
  setEnv({});
  const plain = await page();
  const plainPolicy = await page('/admin/people/1');
  assert.doesNotMatch(plain.html, GOOGLE);
  assert.equal(plainPolicy.csp, POLICY);
  for (const v of ['', ' ', 'on', 'G-8mmhxzzdt', 'UA-12345-1', 'G-12345', 'G-1234567890123', `${ID}"><script>alert(1)</script>`, 'AW-18608206853']) {
    setEnv({ APP_GA_ID: v });
    assert.equal(gaId(), null, v);
    const p = await page();
    assert.equal(p.html, plain.html, `${v}: the page byte for byte`);
    assert.equal((await page('/admin/people/1')).csp, POLICY, `${v}: the policy`);
  }
  // gaHtml with no id hands the page back as it came.
  assert.equal(gaHtml(INDEX, null), INDEX);
  assert.equal(gaHtml(INDEX, 'nope'), INDEX);
});

test('never on staging or the demo, whatever is set', async () => {
  for (const env of ['staging', 'demo']) {
    setEnv({ APP_GA_ID: ID, BASE_ENV: env });
    assert.equal(gaId(), null, env);
    assert.doesNotMatch((await page()).html, GOOGLE, env);
    assert.ok(bootNotes(process.env).some((l) => /APP_GA_ID is set on/.test(l)), `${env}: said at start-up`);
  }
  setEnv({ APP_GA_ID: 'UA-1' });
  assert.ok(bootNotes(process.env).some((l) => /isn’t a Google tag id/.test(l)));
  setEnv({});
  assert.ok(!bootNotes(process.env).some((l) => /APP_GA_ID/.test(l)), 'unset: nothing said');
  setEnv({ APP_GA_ID: ID, BASE_ENV: 'production' });
  assert.equal(gaId(), ID);
  assert.ok(!bootNotes(process.env).some((l) => /APP_GA_ID/.test(l)), 'on hq: nothing to say');
});

test('on: the tag high in <head>, Consent Mode before the config, once however often it passes', async () => {
  setEnv({ APP_GA_ID: ID });
  const { html } = await page();
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(html.indexOf('<script id="bw-ga">') > html.indexOf('<meta charset="utf-8" />'), 'after the charset');
  assert.ok(html.indexOf('<script id="bw-ga">') < html.indexOf('<title>'), 'before anything else');
  assert.ok(head.includes(`<script async id="bw-ga-tag" src="https://www.googletagmanager.com/gtag/js?id=${ID}"></script>`));
  assert.ok(head.indexOf('id="bw-ga"') < head.indexOf('id="bw-ga-tag"'), 'the consent script runs before Google’s loads');
  const s = head.slice(head.indexOf('id="bw-ga"'));
  const at = (x) => { const i = s.indexOf(x); assert.ok(i >= 0, x); return i; };
  assert.ok(at('gtag("consent","default",all("denied"))') < at('gtag("config",ID,{send_page_view:false})'));
  assert.ok(at('gtag("consent","default"') < at('gtag("js"'));
  assert.equal(gaHtml(gaHtml(html, ID), ID), html, 'in once, never twice');
  assert.equal((html.match(/id="bw-ga"/g) || []).length, 1);
  // Not on a page that isn't the app (an unsubscribe page).
  assert.doesNotMatch((await page('/u/x')).html, GOOGLE);
});

test('on: a policy is widened by exactly Google’s listed hosts, where it limits scripts or connections; none is added', async () => {
  setEnv({ APP_GA_ID: ID });
  const { csp } = await page('/admin/people/1');
  assert.equal(csp, "default-src 'self'; script-src 'self' https://www.googletagmanager.com; connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com; img-src 'self' data:");
  const words = (p) => p.split(/[\s;]+/).filter(Boolean);
  const added = words(csp).filter((w) => !words(POLICY).includes(w)).sort();
  assert.deepEqual(added, [...GA_HOSTS['script-src'], ...GA_HOSTS['connect-src']].sort());
  assert.equal(gaCsp(csp), csp, 'once');
  assert.equal(gaCsp("object-src 'none'; base-uri 'self'"), "object-src 'none'; base-uri 'self'", 'the app page’s own: nothing to widen, nothing added');
  assert.equal(gaCsp(null), null);
});

// The page's first script, run as a browser would, at an address carrying
// what must never reach Google.
const runInline = (html, { cookie = '', said = null, storage = true, href = 'https://hq.base.win/join/9f2c4e1a7b3d?q=Jane%20Doe#t=abc', referrer = '' } = {}) => {
  const src = /<script id="bw-ga">([\s\S]*?)<\/script>/.exec(html)[1];
  const u = new URL(href);
  const window = { location: { origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash, href } };
  // This site's own storage; a browser that keeps nothing throws.
  Object.defineProperty(window, 'localStorage', { get() { if (!storage) throw new Error('blocked'); return { getItem: (k) => (k === 'bw-cookies' ? said : null) }; } });
  window.window = window;
  const document = { cookie, referrer };
  vm.runInNewContext(src, { window, document, location: window.location, URL, Date });
  // Across the sandbox's edge: plain data, as Google would read it.
  return { window, layer: JSON.parse(JSON.stringify(window.dataLayer.map((a) => Array.from(a)))) };
};

test('in the page: all denied first, this site’s own yes next, then a clean address and no page view of its own', async () => {
  setEnv({ APP_GA_ID: ID });
  const { html } = await page();
  const denied = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' };
  const none = runInline(html);
  assert.deepEqual(none.layer[0], ['consent', 'default', denied]);
  assert.equal(none.layer.filter((a) => a[0] === 'consent').length, 1, 'no answer yet: denied stays');
  assert.deepEqual(none.layer.find((a) => a[0] === 'set')[1], { page_location: 'https://hq.base.win/join/:id', page_title: '/join/:id', page_referrer: '' });
  assert.deepEqual(none.layer.at(-1), ['config', ID, { send_page_view: false }]);
  assert.equal(none.window.__bwGa.said, null);
  assert.doesNotMatch(JSON.stringify(none.layer), /Jane|9f2c4e1a7b3d|t=abc/);

  const yes = runInline(html, { cookie: '_ga=GA1.1.1.2', said: 'yes', referrer: 'https://hq.base.win/admin/people/2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f?q=jane' });
  assert.deepEqual(yes.layer[1], ['consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' }]);
  assert.equal(yes.layer.find((a) => a[0] === 'set')[1].page_referrer, 'https://hq.base.win/admin/people/:id');
  assert.ok(yes.layer.findIndex((a) => a[0] === 'consent') < yes.layer.findIndex((a) => a[0] === 'config'));

  const no = runInline(html, { said: 'no', referrer: 'https://base.win/pricing/?utm=x' });
  assert.equal(no.layer.filter((a) => a[0] === 'consent').length, 1);
  assert.equal(no.layer.find((a) => a[0] === 'set')[1].page_referrer, 'https://base.win/', 'another site: its origin only');
  assert.equal(no.window.__bwGa.said, 'no');
});

test('in the page: a cookie planted from another *.base.win site (a campaign’s tag manager) grants nothing', async () => {
  setEnv({ APP_GA_ID: ID });
  const { html } = await page();
  for (const o of [{ cookie: 'bw_consent=yes' }, { cookie: 'bw-cookies=yes; _ga=GA1.1.1.2' }, { cookie: 'bw_consent=yes', said: 'no' }, { cookie: 'bw_consent=yes', storage: false }, { said: 'maybe' }]) {
    const r = runInline(html, o);
    assert.equal(r.layer.filter((a) => a[0] === 'consent').length, 1, JSON.stringify(o));
    assert.ok(!JSON.stringify(r.layer).includes('granted'), JSON.stringify(o));
  }
  assert.doesNotMatch(html, /bw_consent|document\.cookie|d\.cookie/, 'the page’s script reads no cookie at all');
});

test('gaPath: ids, tokens, searches and hashes never pass; the screen’s words do', () => {
  const cases = {
    '/': '/',
    '/admin/people': '/admin/people',
    '/admin/people/2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f': '/admin/people/:id',
    '/admin/people?q=Jane%20Doe': '/admin/people',
    '/admin/map?person=2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f': '/admin/map',
    '/join/abcdefabcdef0123': '/join/:id',
    '/join/abcdefghijklmn': '/join/:id',
    '/reset#t=0123456789abcdef': '/reset',
    '/enter#t=bw-entry.v1.xyz': '/enter',
    '/admin/money/receipts/42': '/admin/money/receipts/:id',
    '/admin/settings/services': '/admin/settings/services',
    '/admin/reports/quick/donors': '/admin/reports/quick/donors',
    '/admin/gatherings/7/seating': '/admin/gatherings/:id/seating',
    '/admin/people/Jane%20Doe': '/admin/people/:id',
    '/admin/people/JaneDoe': '/admin/people/:id',
    '/admin/x/jane@example.org': '/admin/x/:id',
    '/admin/x/averyveryverylongwordthatisnotascreen': '/admin/x/:id',
    '/imaginesurrey/field/door/12': '/imaginesurrey/field/door/:id',
    '': '/',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(gaPath(from), to, from);
});

test('clientIdOf: the _ga cookie’s last two parts; anything else, none', () => {
  assert.equal(clientIdOf('GA1.1.123.456'), '123.456');
  assert.equal(clientIdOf('GA1.2.123456789.1700000000'), '123456789.1700000000');
  assert.equal(clientIdOf('123456789.1700000000'), '123456789.1700000000');
  for (const v of [null, undefined, '', 'GA1.1.abc.456', 'jane@example.org', '1.2.3', 'GA1.1.123', `GA1.1.${'9'.repeat(21)}.1`]) assert.equal(clientIdOf(v), null, String(v));
});

test('the server: no field about Google anywhere, and no address of its own while off', async () => {
  for (const on of [false, true]) {
    setEnv(on ? { APP_GA_ID: ID } : {});
    for (const path of ['/api/auth/me', '/api/auth/setup']) {
      const r = await mgr.get(path);
      assert.equal(r.status, 200, path);
      assert.doesNotMatch(JSON.stringify(r.json), GOOGLE, `${path} (${on ? 'on' : 'off'})`);
    }
  }
  setEnv({});
  assert.equal((await mgr.post('/api/ga/client', { client_id: 'GA1.1.123.456' })).status, 404);
  assert.equal((await mgr.req('DELETE', '/api/ga/client', {})).status, 404);
  assert.equal((await db.query('select count(*)::int as n from ga_clients')).rows[0].n, 0);
});

test('on: the browser’s client id kept against the person; a no forgets it', async () => {
  setEnv({ APP_GA_ID: ID });
  const me = (await mgr.get('/api/auth/me')).json.user.id;
  assert.equal((await mgr.post('/api/ga/client', { client_id: 'jane@example.org' })).status, 400);
  assert.equal((await mgr.post('/api/ga/client', { client_id: 'GA1.1.123.456' })).status, 200);
  assert.equal((await db.query('select client_id from ga_clients where user_id = $1', [me])).rows[0].client_id, '123.456');
  assert.equal((await mgr.post('/api/ga/client', { client_id: '777.888' })).status, 200);
  assert.equal((await db.query('select client_id from ga_clients where user_id = $1', [me])).rows[0].client_id, '777.888');
  assert.equal((await new Client().post('/api/ga/client', { client_id: '1.2' })).status, 401, 'signed in only');
  assert.equal((await mgr.req('DELETE', '/api/ga/client', {})).status, 200);
  assert.equal((await db.query('select count(*)::int as n from ga_clients where user_id = $1', [me])).rows[0].n, 0);
});

// ── Server events (Measurement Protocol) ──
const fakeFetch = (answer = { status: 204, body: {} }) => {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(answer.status === 204 ? null : JSON.stringify(answer.body), { status: answer.status });
  };
  f.calls = calls;
  return f;
};
const fakeLog = () => { const lines = []; const put = (...a) => lines.push(a.join(' ')); return { lines, info: put, warn: put, error: put, log: put }; };

test('mpSend: off without both settings, and never without a client id', async () => {
  const f = fakeFetch();
  for (const env of [{}, { APP_GA_ID: ID }, { GA_API_SECRET: SECRET }, { APP_GA_ID: ID, GA_API_SECRET: SECRET, BASE_ENV: 'demo' }, { APP_GA_ID: 'bad', GA_API_SECRET: SECRET }]) {
    assert.equal(mpSettings(env), null, JSON.stringify(Object.keys(env)));
    assert.deepEqual(await mpSend({ clientId: '1.2', events: [{ name: 'purchase' }] }, { env, fetch: f }), { sent: false, why: 'off' });
  }
  const env = { APP_GA_ID: ID, GA_API_SECRET: SECRET };
  assert.equal((await mpSend({ events: [{ name: 'purchase' }] }, { env, fetch: f })).why, 'no client id');
  assert.equal((await mpSend({ clientId: 'jane@example.org', events: [{ name: 'purchase' }] }, { env, fetch: f })).why, 'no client id');
  assert.equal((await mpSend({ clientId: '1.2', events: [{ name: 'Bad Name' }] }, { env, fetch: f })).why, 'no event');
  assert.equal(f.calls.length, 0);
});

test('mpSend: on, the event to Google’s address with the client id and user id; GA_DEBUG=on to its checking address', async () => {
  const f = fakeFetch();
  const log = fakeLog();
  const env = { APP_GA_ID: ID, GA_API_SECRET: SECRET };
  const r = await mpSend({ clientId: 'GA1.1.123.456', userId: 'u-1', events: [{ name: 'purchase', params: { currency: 'USD', value: 19, transaction_id: 't1' } }] }, { env, fetch: f, log });
  assert.deepEqual(r, { sent: true });
  const u = new URL(f.calls[0].url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://www.google-analytics.com/mp/collect');
  assert.equal(u.searchParams.get('measurement_id'), ID);
  assert.equal(u.searchParams.get('api_secret'), SECRET);
  assert.equal(f.calls[0].init.method, 'POST');
  assert.deepEqual(f.calls[0].body, { client_id: '123.456', user_id: 'u-1', events: [{ name: 'purchase', params: { currency: 'USD', value: 19, transaction_id: 't1' } }] });
  const d = fakeFetch({ status: 200, body: { validationMessages: [{ description: 'bad param' }] } });
  await mpSend({ clientId: '1.2', events: [{ name: 'login' }] }, { env: { ...env, GA_DEBUG: 'on' }, fetch: d, log });
  assert.equal(new URL(d.calls[0].url).pathname, '/debug/mp/collect');
  assert.ok(log.lines.some((l) => /bad param/.test(l)), 'the check’s answer in the log');
  assert.ok(!log.lines.some((l) => l.includes(SECRET)));
});

test('mpSend: a slow or broken Google never holds anything up, never throws, never says the secret', async () => {
  const env = { APP_GA_ID: ID, GA_API_SECRET: SECRET };
  const log = fakeLog();
  const hang = (url, init) => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => reject(Object.assign(new Error(`aborted ${url}`), { name: 'AbortError' }))); });
  const t0 = Date.now();
  assert.deepEqual(await mpSend({ clientId: '1.2', events: [{ name: 'login' }] }, { env, fetch: hang, timeoutMs: 50, log }), { sent: false, why: 'no answer in time' });
  assert.ok(Date.now() - t0 < 2000);
  const broken = async (url) => { throw new Error(`fetch failed for ${url}`); };
  assert.deepEqual(await mpSend({ clientId: '1.2', events: [{ name: 'login' }] }, { env, fetch: broken, log }), { sent: false, why: 'no connection' });
  const refused = fakeFetch({ status: 500, body: { url: 'x' } });
  assert.equal((await mpSend({ clientId: '1.2', events: [{ name: 'login' }] }, { env, fetch: refused, log })).sent, false);
  assert.ok(log.lines.length >= 3);
  for (const l of log.lines) assert.ok(!l.includes(SECRET), l);
});

test('mpForUser: only with a client id kept for the person', async () => {
  setEnv({ APP_GA_ID: ID });
  const me = (await mgr.get('/api/auth/me')).json.user.id;
  const env = { APP_GA_ID: ID, GA_API_SECRET: SECRET };
  const f = fakeFetch();
  assert.equal((await mpForUser(db, me, [{ name: 'login' }], { env, fetch: f })).why, 'no client id');
  assert.equal(f.calls.length, 0);
  await mgr.post('/api/ga/client', { client_id: 'GA1.1.5.6' });
  assert.deepEqual(await mpForUser(db, me, [{ name: 'login' }], { env, fetch: f }), { sent: true });
  assert.deepEqual(f.calls[0].body, { client_id: '5.6', user_id: me, events: [{ name: 'login', params: {} }] });
  assert.equal((await mpForUser(db, me, [{ name: 'login' }], { env: {}, fetch: f })).why, 'off');
});

test('off: nothing the server does reaches Google', async () => {
  setEnv({});
  const real = globalThis.fetch;
  const google = [];
  globalThis.fetch = async (url, init) => {
    if (/google-analytics|googletagmanager|analytics\.google/.test(String(url))) { google.push(String(url)); return new Response(null, { status: 204 }); }
    return real(url, init);
  };
  try {
    await page();
    await mgr.get('/api/auth/me');
    await mgr.action('person.create', { name: 'Jane Doe' });
    await mpSend({ clientId: '1.2', events: [{ name: 'login' }] });
    await mpForUser(db, (await mgr.get('/api/auth/me')).json.user.id, [{ name: 'login' }]);
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(google, []);
});

// ── The browser's side (web/src/ga.js), with a stand-in page and tag ──
const browser = ({ on = true, cookie = '', said = null } = {}) => {
  const calls = [];
  const posts = [];
  const kept = new Map(said ? [['bw-cookies', said]] : []);
  const window = {
    location: { origin: 'https://hq.base.win', pathname: '/admin/people/2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f', hostname: 'hq.base.win', protocol: 'https:' },
    localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) },
    dispatchEvent() {},
  };
  if (on) { window.__bwGa = { id: ID, path: gaPath, said: null }; window.gtag = (...a) => calls.push(a); }
  globalThis.window = window;
  globalThis.document = { cookie };
  globalThis.fetch = async (url, init) => { posts.push({ url, init }); return new Response('{}'); };
  return { calls, posts, window, kept };
};
const realFetch = globalThis.fetch;
const W = await import('../../web/src/ga.js');
const done = () => { W.gaSignedOut(); delete globalThis.window; delete globalThis.document; globalThis.fetch = realFetch; };

test('web: off, every function does nothing', () => {
  const b = browser({ on: false, cookie: '_ga=GA1.1.1.2', said: 'yes' });
  try {
    assert.equal(W.gaOn(), false);
    W.gaSignedIn({ user: { id: 'u1', email: 'jane@example.org' } });
    W.gaPage();
    W.gaEvent('login', { method: 'email' });
    W.gaAction('person.create');
    W.chooseCookies('yes');
    assert.deepEqual(b.posts, []);
    assert.equal(b.window.gtag, undefined);
  } finally { done(); }
});

test('web: the user id is the account id, never an email, and like the email only after a yes', () => {
  const b = browser({ cookie: '_ga=GA1.1.1.2; bw_consent=yes' });
  try {
    // No answer here yet (a planted bw_consent cookie is not one): nothing about the person.
    W.gaSignedIn({ user: { id: '2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f', email: 'jane@example.org', name: 'Jane Doe' } });
    assert.deepEqual(b.calls, [], 'no user id, no email, no name without a yes');
    assert.deepEqual(b.posts, [], 'no client id sent without a yes');
    // The yes, given here: the account id, then the email to scramble.
    W.chooseCookies('yes');
    assert.equal(b.kept.get('bw-cookies'), 'yes', 'kept in this site’s own storage');
    assert.deepEqual(b.calls.slice(0, 3), [
      ['consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' }],
      ['set', { user_id: '2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f' }],
      ['set', 'user_data', { email: 'jane@example.org' }],
    ]);
    W.gaSignedOut();
    assert.deepEqual(b.calls.slice(-2), [['set', { user_id: null }], ['set', 'user_data', {}]]);
    // base.win support in from the control centre: no user id at all.
    b.calls.length = 0;
    W.gaSignedIn({ user: { id: 'u2', email: 'support@example.org' }, operator: { until: 'x' } });
    assert.deepEqual(b.calls, []);
  } finally { done(); }
  const n = browser({ said: 'no', cookie: '_ga=GA1.1.1.2' });
  try {
    W.gaSignedIn({ user: { id: 'u4', email: 'jane@example.org' } });
    W.gaSignedIn({ user: { id: 'u4', email: 'jane@example.org' } });
    assert.deepEqual(n.calls, [], 'a no: no user id, no email');
    assert.deepEqual(n.posts.map((p) => p.init.method), ['DELETE'], 'a client id kept from an earlier yes goes, once a page');
  } finally { done(); }
  const y = browser({ cookie: '_ga=GA1.1.123.456', said: 'yes' });
  try {
    W.gaSignedIn({ user: { id: 'u3', email: 'jane@example.org' } });
    assert.deepEqual(y.calls[0], ['set', { user_id: 'u3' }]);
    assert.deepEqual(y.calls[1], ['set', 'user_data', { email: 'jane@example.org' }]);
    for (const c of y.calls) if (c[1]?.user_id !== undefined) assert.doesNotMatch(String(c[1].user_id), /@/);
    assert.equal(y.posts.length, 1);
    assert.equal(y.posts[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(y.posts[0].init.body), { client_id: '123.456' });
  } finally { done(); }
});

test('web: page views at the cleaned address; events by name with a fixed word only', () => {
  const b = browser();
  try {
    W.gaPage('/admin/people/2b1f0c4e-8d3a-4c1b-9e2f-0a1b2c3d4e5f');
    assert.deepEqual(b.calls.at(-1), ['event', 'page_view', { page_location: 'https://hq.base.win/admin/people/:id', page_title: '/admin/people/:id' }]);
    W.gaPage('/join/abc123def456');
    assert.equal(b.calls.at(-1)[2].page_location, 'https://hq.base.win/join/:id');
    assert.equal(b.calls.at(-1)[2].page_referrer, 'https://hq.base.win/admin/people/:id');
    b.calls.length = 0;
    W.gaEvent('login', { method: 'email', email: 'jane@example.org', name: 'Jane' });
    W.gaEvent('sign_up', { method: 'Jane Doe' });
    W.gaEvent('not_an_event', {});
    W.gaAction('person.create');
    W.gaAction('person.update');
    assert.deepEqual(b.calls, [['event', 'login', { method: 'email' }], ['event', 'sign_up', {}], ['event', 'contact_created', {}]]);
  } finally { done(); }
});

test('web: a no clears Google’s cookies and the id kept on the server', () => {
  const b = browser({ cookie: '_ga=GA1.1.1.2', said: 'yes' });
  const written = [];
  let jar = '_ga=GA1.1.1.2; _ga_8MMHXZZ7DT=x; other=1';
  Object.defineProperty(globalThis.document, 'cookie', { get: () => jar, set: (v) => written.push(v), configurable: true });
  try {
    W.gaSignedIn({ user: { id: 'u9', email: 'x@example.org' } });
    b.calls.length = 0;
    W.chooseCookies('no');
    assert.equal(b.kept.get('bw-cookies'), 'no');
    assert.ok(!written.some((w) => /bw_consent|bw-cookies/.test(w)), 'no consent cookie for all of base.win');
    assert.ok(b.calls.some((c) => c[0] === 'set' && c[1]?.user_id === null), 'the user id taken back');
    assert.ok(b.calls.some((c) => c[0] === 'set' && c[1] === 'user_data' && Object.keys(c[2]).length === 0), 'the email taken back');
    assert.ok(written.some((w) => w.startsWith('_ga=;expires=')));
    assert.ok(written.some((w) => w.startsWith('_ga_8MMHXZZ7DT=;expires=')));
    assert.ok(!written.some((w) => w.startsWith('other=')));
    assert.deepEqual(b.calls.find((c) => c[0] === 'consent'), ['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' }]);
    assert.equal(b.posts.at(-1).init.method, 'DELETE');
    jar = '';
  } finally { done(); }
});

test('web: a no given in another tab of hq holds here at once; another key or a bad value does nothing', () => {
  const b = browser({ said: 'yes', cookie: '_ga=GA1.1.1.2' });
  try {
    b.window.__bwGa.said = 'yes';
    W.gaSignedIn({ user: { id: 'u7', email: 'x@example.org' } });
    assert.ok(b.calls.some((c) => c[1]?.user_id === 'u7'));
    b.calls.length = 0;
    W.gaChoiceElsewhere({ key: 'other', newValue: 'no' });
    W.gaChoiceElsewhere({ key: 'bw-cookies', newValue: 'maybe' });
    assert.deepEqual(b.calls, []);
    W.gaChoiceElsewhere({ key: 'bw-cookies', newValue: 'no' });
    assert.deepEqual(b.calls[0], ['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' }]);
    assert.ok(b.calls.some((c) => c[1]?.user_id === null));
    assert.equal(b.posts.at(-1).init.method, 'DELETE');
  } finally { done(); }
});

test('the app’s source: the tag only through the server, and its own page unchanged', () => {
  assert.doesNotMatch(INDEX, GOOGLE, 'web/index.html as built holds nothing of Google');
  const main = readFileSync(new URL('../../web/src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /const ga = gaOn\(\);/);
  assert.match(main, /\{ga && <CookieChoice \/>\}/);
});
