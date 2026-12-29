// The sign-up desk behind base.win/start (ext/start): off everywhere but
// base.win's own server and never on the demo; who may call it (base.win's
// own pages, exactly, with no cookies); what the form is offered in every
// state the control centre can say; the check of the form; the waitlist;
// whether an address is free (sign-ups, the control centre's names, DNS);
// the payment page exactly as Stripe is asked for it; the progress, what
// Stripe says became of a payment, and closing an unpaid page; the first
// sign-in link, sealed and handed only to the browser that paid; the purge;
// taking a place in one step, how long an unpaid page holds one, how many
// one address may have open, and whose page a new sign-up may replace; the
// list (one row for an email, only so many, no phone); a control centre
// gone quiet (nothing taken, the open pages closed a few a minute);
// and that no answer gives away a token, a hash, the key or the sealed link.
// Stripe, DNS and Turnstile are stand-ins: nothing here reaches the internet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { bothNames } from '../../shared/old-names.js';
import { partnersIn } from '../../scripts/front-partner-names.mjs';

const { freshDb, runTag } = await import('./helpers.js');
const { app } = await import('../index.js');
const { W, steps, KIND_WORDS } = await import('../ext/start/words.js');
const rules = await import('../ext/start/rules.js');
const store = await import('../ext/start/store.js');
const { _setDnsForTest, _setTurnstileForTest } = await import('../ext/start/outside.js');
const { TABLES, unregistered } = await import('../ext/deletepeople/registry.js');
const { KINDS: DEMO_KINDS } = await import('../demo/kinds/index.js');

const SETTINGS = ['START_DESK', 'START_STRIPE_KEY', 'START_TURNSTILE_SITE_KEY', 'START_TURNSTILE_SECRET', 'STRIPE_API_BASE',
  'BASE_FORM_ORIGINS', 'DEMO_SANDBOXES', ...['BASE_TWO_STEP_KEY', 'BASE_ENV', 'BASE_DEMO_EMAIL', 'BASE_CLOCK_SHIFT_MS'].flatMap(bothNames)];
const kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
const LIVE_KEY = 'rk_live_made_up_for_the_desk_test';
const TEST_KEY = 'rk_test_made_up_for_the_desk_test';
const SEAL_KEY = 'a-sealing-key-made-up-for-the-desk-test-0123456789';
const NEW_SEAL_KEY = 'the-next-sealing-key-made-up-for-the-desk-test-987';
const PREVIEW_CODE = 'a-preview-code-made-up-for-the-test';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// ── Stripe, stood in ──
const stand = {
  base: '', calls: [], sessions: new Map(), n: 0, failCreate: false, failRead: false, failExpire: false, badUrl: false,
  pay(id, { risk = 'normal', livemode = true, charge = true } = {}) {
    const s = this.sessions.get(id);
    Object.assign(s, {
      status: 'complete', payment_status: 'paid', livemode,
      payment_intent: {
        id: `pi_${id}`, object: 'payment_intent',
        latest_charge: charge ? { id: `ch_${id}`, object: 'charge', created: Math.floor(Date.now() / 1000), outcome: { risk_level: risk } } : null,
      },
    });
  },
  expire(id) { this.sessions.get(id).status = 'expired'; },
};
const view = (s) => ({ id: s.id, object: 'checkout.session', status: s.status, payment_status: s.payment_status, livemode: s.livemode, url: s.url, payment_intent: s.payment_intent });
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://stand.test');
    const call = { method: req.method, path: url.pathname, query: url.search, headers: req.headers, form: new URLSearchParams(raw) };
    stand.calls.push(call);
    const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.pathname === '/turnstile') return send(200, { success: call.form.get('response') === 'a-person' });
    if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      if (stand.failCreate) return send(402, { error: { type: 'invalid_request_error', message: 'Stripe’s own words, never shown' } });
      const id = `cs_test_${runTag}_${++stand.n}`;
      const s = { id, status: 'open', payment_status: 'unpaid', livemode: false, payment_intent: null, url: stand.badUrl ? `http://pay.example.test/${id}` : `https://pay.example.test/${id}` };
      stand.sessions.set(id, s);
      return send(200, view(s));
    }
    const m = /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(url.pathname);
    const s = m && stand.sessions.get(decodeURIComponent(m[1]));
    if (!s) return send(404, { error: { message: 'No such checkout session' } });
    if (req.method === 'GET' && !m[2]) return stand.failRead ? send(500, { error: { message: 'down' } }) : send(200, view(s));
    if (req.method === 'POST' && m[2]) {
      if (stand.failExpire) return send(500, { error: { message: 'down' } });
      if (s.status !== 'open') return send(400, { error: { message: 'Only an open Checkout Session can be expired.' } });
      s.status = 'expired';
      return send(200, view(s));
    }
    return send(404, { error: { message: 'no such route' } });
  });
});
const sessionCalls = (method, path) => stand.calls.filter((c) => c.method === method && c.path === path).length;

// ── DNS, stood in: nothing answers unless a test says so ──
const dnsAsked = [];
const dnsError = (code) => Object.assign(new Error(code), { code });
const dnsNone = async (name, type) => {
  dnsAsked.push(name);
  throw dnsError(type === 'A' ? 'ENOTFOUND' : 'ENODATA');
};

let db;
before(async () => {
  db = await freshDb();
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  stand.base = `http://127.0.0.1:${server.address().port}`;
  _setDnsForTest(dnsNone);
  // The tests here open far more payment pages than an hour brings; the
  // limits on all of them together have a test of their own.
  store._setCapsForTest({ pagesHour: Infinity, listDay: Infinity });
});
after(() => {
  store._setCapsForTest();
  _setDnsForTest(null);
  _setTurnstileForTest(null);
  server.close();
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// The desk on, as on base.win's own server.
const deskUp = () => {
  for (const k of SETTINGS) delete process.env[k];
  Object.assign(process.env, {
    START_DESK: 'on', START_STRIPE_KEY: LIVE_KEY, STRIPE_API_BASE: stand.base, BASE_FORM_ORIGINS: 'https://base.win,https://www.base.win', BASE_TWO_STEP_KEY: SEAL_KEY,
  });
};
// What the control centre says (a later change writes this row; here, the
// test), said `ago` before now by the desk's own clock (which a test may move).
const deskNow = () => Date.now() + (Number(process.env.BASE_CLOCK_SHIFT_MS) || 0);
const say = ({ mode = 'open', capacity = 1000, breaker = false, code = null, taken = [], ago = 0 } = {}) => db.query(
  `insert into start_state (id, mode, capacity, breaker, preview_hash, taken, said_at) values (1, $1, $2, $3, $4, $5, $6)
   on conflict (id) do update set mode = $1, capacity = $2, breaker = $3, preview_hash = $4, taken = $5, said_at = $6`,
  [mode, capacity, breaker, code ? store.sha256hex(code) : null, JSON.stringify(taken), new Date(deskNow() - ago)],
);
const unsay = () => db.query('delete from start_state');
const countRows = async () => Number((await db.query('select count(*)::int as n from start_signups')).rows[0].n);

// Every answer the desk gives here, for the last test; and where t and k were handed out.
const answers = [];
const handedOut = new Map();
let ipN = 0;
const ask = async (method, path, { body, raw, origin = 'https://base.win', type = 'application/json', ip, cookie } = {}) => {
  ipN += 1;
  const headers = { 'x-forwarded-for': ip || `10.7.${(ipN >> 8) & 255}.${ipN & 255}` };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  if (payload !== undefined && type) headers['content-type'] = type;
  const res = await app.request(path, { method, headers, body: payload });
  const text = await res.text();
  // What a request sets going after its answer (payment pages closed once
  // the control centre is quiet) is done before the test goes on.
  await store._quietSettledForTest();
  let json = null;
  try { json = JSON.parse(text); } catch { /* no body */ }
  answers.push({ what: `${method} ${path}`, text: `${[...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n${text}` });
  if (json?.t) handedOut.set(json.t, answers.length - 1);
  if (json?.k) handedOut.set(json.k, answers.length - 1);
  return { status: res.status, json, headers: res.headers };
};

// A sign-up as the form sends it. Addresses and emails are this run's own
// (npm run test:pg -- --twice finds the first run's rows), and only letters
// and digits that spell no review word.
const RUN = String(parseInt(runTag, 36) % 1e8);
let n = 0;
const slugOf = () => `t${RUN}-${++n}`;
const form = (over = {}) => ({
  name: 'Avery Chen', email: `avery+${RUN}-${++n}@example.org`, phone: '604-555-0100', org_name: 'Avery for Council', kind: 'candidate',
  office: 'City council', election_date: '2030-10-19', country: 'CA', region: 'BC', city: 'Surrey', slug: slugOf(),
  tz: 'America/Vancouver', agree: true, terms_version: '2026-12-04', plan: 'free', first_use: ['people'], website: '', ...over,
});
const signUp = async (over = {}) => {
  const r = await ask('POST', '/start/api/signup', { body: form(over) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const row = await store.rowById(db, r.json.id);
  return { ...r.json, slug: row.slug, email: row.email, session: row.stripe_session };
};
const poll = async (s) => (await ask('GET', `/start/api/status?id=${s.id}&t=${s.t}`)).json;
// So that the next poll asks Stripe (it asks at most once in 5 s).
const stale = (s) => db.query('update start_signups set stripe_checked_at = null where id = $1', [s.id]);

test('off unless START_DESK=on, and never on the demo: every address is 404 and nothing is kept', async () => {
  deskUp();
  await say();
  const rows = await countRows();
  const calls = stand.calls.length;
  const everywhere = async (label) => {
    for (const [method, path, body] of [
      ['GET', '/start/api/config'], ['GET', '/start/api/check-name?slug=avery'], ['GET', '/start/api/status?id=x&t=y'],
      ['POST', '/start/api/signup', form()], ['POST', '/start/api/link', {}], ['POST', '/start/api/cancel', {}],
      ['OPTIONS', '/start/api/signup'], ['GET', '/start/api/nothing-here'], ['GET', '/start/api'],
    ]) {
      const r = await ask(method, path, { body });
      assert.equal(r.status, 404, `${label}: ${method} ${path}`);
      assert.deepEqual(r.json, { error: 'not here' }, `${label}: ${method} ${path}`);
      assert.equal(r.headers.get('access-control-allow-origin'), null, `${label}: no page is let in`);
    }
  };
  delete process.env.START_DESK;
  await everywhere('unset');
  process.env.START_DESK = 'yes';
  await everywhere('anything but on');
  process.env.START_DESK = 'on';
  process.env.BASE_ENV = 'demo';
  await everywhere('the demo');
  process.env.BASE_ENV = 'staging';
  process.env.BASE_DEMO_EMAIL = 'demo@example.org';
  await everywhere('a server showing the demo');
  assert.equal(await countRows(), rows, 'nothing kept');
  assert.equal(stand.calls.length, calls, 'Stripe never asked');
  deskUp();
  assert.equal((await ask('GET', '/start/api/config')).status, 200, 'on: it answers');
});

test('CORS: base.win’s own pages exactly, never "*", never credentials, no cookies', async () => {
  deskUp();
  await say();
  for (const origin of ['https://base.win', 'https://www.base.win']) {
    const r = await ask('GET', '/start/api/config', { origin, cookie: 'base_session=someone' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), origin);
    assert.match(r.headers.get('vary') || '', /\bOrigin\b/);
    assert.equal(r.headers.get('access-control-allow-credentials'), null);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.match(r.headers.get('content-type'), /^application\/json/);
  }
  for (const origin of ['https://evil.example', 'http://base.win', 'https://base.win.evil.example', 'https://evil-base.win', 'null', 'https://BASE.WIN']) {
    const r = await ask('GET', '/start/api/config', { origin });
    assert.equal(r.status, 200, 'anyone may read what the form is offered');
    assert.equal(r.headers.get('access-control-allow-origin'), null, `${origin} is not let in`);
  }
  // The browser's question before a post.
  const asked = await ask('OPTIONS', '/start/api/signup', { origin: 'https://base.win' });
  assert.equal(asked.status, 204);
  assert.equal(asked.headers.get('access-control-allow-origin'), 'https://base.win');
  assert.equal(asked.headers.get('access-control-allow-methods'), 'GET, POST');
  assert.equal(asked.headers.get('access-control-allow-headers'), 'Content-Type');
  assert.equal(asked.headers.get('access-control-max-age'), '600');
  assert.equal(asked.headers.get('access-control-allow-credentials'), null);
  const elsewhere = await ask('OPTIONS', '/start/api/signup', { origin: 'https://evil.example' });
  assert.equal(elsewhere.status, 204);
  assert.equal(elsewhere.headers.get('access-control-allow-origin'), null);
  // Posts: from base.win's own pages, as JSON, small. Nothing kept, Stripe never asked.
  const rows = await countRows();
  const calls = stand.calls.length;
  for (const path of ['/start/api/signup', '/start/api/link', '/start/api/cancel']) {
    const none = await ask('POST', path, { body: form(), origin: null });
    assert.equal(none.status, 403, `${path}: no Origin`);
    assert.deepEqual(none.json, { error: 'not from base.win' });
    const other = await ask('POST', path, { body: form(), origin: 'https://evil.example' });
    assert.equal(other.status, 403, `${path}: another site`);
    assert.deepEqual(other.json, { error: 'not from base.win' });
    assert.equal(other.headers.get('access-control-allow-origin'), null);
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonp', null]) {
      const r = await ask('POST', path, { raw: JSON.stringify(form()), type });
      assert.equal(r.status, 415, `${path}: ${type}`);
      assert.deepEqual(r.json, { error: W.json });
    }
    const big = await ask('POST', path, { body: { ...form(), padding: 'x'.repeat(8 * 1024) } });
    assert.equal(big.status, 413, `${path}: over 8 KB`);
    assert.deepEqual(big.json, { error: W.tooBig });
    for (const raw of ['not json', '[1, 2]', 'null', '"a"']) {
      const r = await ask('POST', path, { raw });
      assert.equal(r.status, 400, `${path}: ${raw}`);
      assert.deepEqual(r.json, { error: W.json });
    }
  }
  // 8 KB exactly is taken (the link route then says there is no link).
  const edge = JSON.stringify({ id: 'x', pad: 'y'.repeat(8 * 1024 - 19) });
  assert.equal(Buffer.byteLength(edge), 8 * 1024);
  assert.equal((await ask('POST', '/start/api/link', { raw: edge, type: 'application/json; charset=utf-8' })).status, 404);
  assert.equal((await ask('POST', '/start/api/link', { raw: `${edge} ` })).status, 413);
  assert.equal(await countRows(), rows);
  assert.equal(stand.calls.length, calls);
  // No page named: nobody is let in, and nobody may post.
  process.env.BASE_FORM_ORIGINS = '';
  const r = await ask('GET', '/start/api/config');
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal((await ask('POST', '/start/api/signup', { body: form() })).status, 403);
});

test('config: what the form is offered in every state the control centre can say', async () => {
  deskUp();
  const config = async (query = '') => (await ask('GET', `/start/api/config${query}`)).json;
  await unsay();
  assert.deepEqual(await config(), {
    open: false, mode: 'closed', turnstile_site_key: null, fee: { cents: 1900, currency: 'usd' }, terms_version: '2026-12-04',
    plans: ['free'], kinds: ['candidate', 'slate', 'nomination', 'organization', 'fundraising'],
  }, 'never said: closed');
  await say({ mode: 'off' });
  assert.equal((await config()).mode, 'closed', 'said off');
  await say({ mode: 'open' });
  assert.deepEqual([(await config()).mode, (await config()).open], ['open', true], 'open, with a live key');

  await say({ mode: 'preview', code: PREVIEW_CODE });
  assert.deepEqual([(await config()).mode, (await config()).open], ['closed', false], 'preview, without its code');
  assert.equal((await config('?preview=another-code')).mode, 'closed', 'preview, another code');
  assert.deepEqual([(await config(`?preview=${PREVIEW_CODE}`)).mode, (await config(`?preview=${PREVIEW_CODE}`)).open], ['preview', true], 'preview, its code');
  process.env.START_STRIPE_KEY = TEST_KEY;
  assert.equal((await config(`?preview=${PREVIEW_CODE}`)).mode, 'preview', 'preview takes a test key');
  await say({ mode: 'open' });
  assert.deepEqual([(await config()).mode, (await config()).open], ['waitlist', true], 'open never takes a test payment');

  const waits = [
    ['what it said is over two minutes old', () => say({ ago: 2 * MINUTE + 5000 })],
    ['sales are paused', () => say({ breaker: true })],
    ['no place is free', async () => say({ capacity: await store.holdingCount(db) })],
    ['no capacity at all', () => say({ capacity: 0 })],
    ['no payment key', async () => { await say(); delete process.env.START_STRIPE_KEY; }],
    ['a key of another shape', async () => { await say(); process.env.START_STRIPE_KEY = 'pk_live_made_up_for_the_desk_test'; }],
    ['no page may send the form', async () => { await say(); process.env.BASE_FORM_ORIGINS = ''; }],
    ['nothing to seal the link with', async () => { await say(); delete process.env.BASE_TWO_STEP_KEY; }],
    ['a sealing key too short to use', async () => { await say(); process.env.BASE_TWO_STEP_KEY = 'short'; }],
  ];
  for (const [why, set] of waits) {
    deskUp();
    await set();
    assert.deepEqual([(await config()).mode, (await config()).open], ['waitlist', true], why);
  }
  deskUp();
  await say({ mode: 'preview', code: PREVIEW_CODE, breaker: true });
  assert.equal((await config(`?preview=${PREVIEW_CODE}`)).mode, 'waitlist', 'preview, with its code, sales paused');
  assert.equal((await config()).mode, 'closed', 'and still closed to everyone else');
  await say({ ago: 2 * MINUTE - 10_000 });
  assert.equal((await config()).mode, 'open', 'under two minutes old');
  // Over ten minutes old: not even the list, whatever it last said.
  assert.deepEqual([store.STATE_FRESH_MS, store.STATE_GONE_MS], [2 * MINUTE, 10 * MINUTE]);
  await say({ ago: 10 * MINUTE - 10_000 });
  assert.deepEqual([(await config()).mode, (await config()).open], ['waitlist', true], 'under ten minutes old: the list');
  await say({ ago: 10 * MINUTE + 5000 });
  assert.deepEqual([(await config()).mode, (await config()).open], ['closed', false], 'over ten minutes old: closed');
  await say({ ago: 10 * MINUTE + 5000, breaker: true });
  assert.equal((await config()).mode, 'closed', 'closed, not the list, whatever else would make it the list');
  await say({ mode: 'preview', code: PREVIEW_CODE, ago: 10 * MINUTE + 5000 });
  assert.equal((await config(`?preview=${PREVIEW_CODE}`)).mode, 'closed', 'and for the preview, with its code');
  await say();
  await say({ capacity: (await store.holdingCount(db)) + 1 });
  assert.equal((await config()).mode, 'open', 'one place free');

  // Turnstile's box: both keys or neither.
  process.env.START_TURNSTILE_SITE_KEY = 'a-site-key-made-up';
  assert.equal((await config()).turnstile_site_key, null, 'not without its secret');
  process.env.START_TURNSTILE_SECRET = 'a-secret-made-up';
  assert.equal((await config()).turnstile_site_key, 'a-site-key-made-up');
});

test('the form: every field checked, with words that say what to fix', async () => {
  const at = Date.parse('2026-12-14T20:00:00Z'); // noon in Vancouver
  const good = rules.checkSignup(form({ slug: 'avery-for-council' }), at);
  assert.equal(good.ok, true, JSON.stringify(good.errors));
  assert.deepEqual(good.errors, {});
  const wrong = (over, field, words) => {
    const r = rules.checkSignup(form(over), at);
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.equal(r.data, null);
    assert.equal(r.errors[field], words, `${JSON.stringify(over).slice(0, 80)} → ${field}`);
  };
  wrong({ name: '' }, 'name', W.field.name);
  wrong({ name: '   ' }, 'name', W.field.name);
  wrong({ name: 'x'.repeat(121) }, 'name', W.field.name);
  wrong({ name: 42 }, 'name', W.field.name);
  wrong({ email: 'not-an-email' }, 'email', W.field.email);
  wrong({ email: `${'a'.repeat(250)}@example.org` }, 'email', W.field.email);
  wrong({ email: undefined }, 'email', W.field.email);
  wrong({ phone: '1'.repeat(41) }, 'phone', W.field.phone);
  wrong({ org_name: '' }, 'org_name', W.field.org_name);
  wrong({ org_name: 'x'.repeat(121) }, 'org_name', W.field.org_name);
  wrong({ kind: 'party' }, 'kind', W.field.kind);
  wrong({ kind: undefined }, 'kind', W.field.kind);
  wrong({ office: 'x'.repeat(121) }, 'office', W.field.office);
  wrong({ election_date: undefined }, 'election_date', W.field.election_date);
  wrong({ election_date: '2030-02-30' }, 'election_date', W.field.election_date);
  wrong({ election_date: '19/10/2030' }, 'election_date', W.field.election_date);
  wrong({ election_date: '2026-12-13' }, 'election_date', W.field.election_date);
  wrong({ election_date: '2101-01-01' }, 'election_date', W.field.election_date);
  // Today is today where the applicant is: already the 15th in Kiribati.
  assert.equal(rules.checkSignup(form({ election_date: '2026-12-14' }), at).ok, true);
  wrong({ election_date: '2026-12-14', tz: 'Pacific/Kiritimati' }, 'election_date', W.field.election_date);
  wrong({ country: 'Canada' }, 'country', W.field.country);
  wrong({ country: 'ca' }, 'country', W.field.country);
  wrong({ country: 'US', region: 'x'.repeat(81) }, 'region', W.field.region);
  wrong({ region: 'Lower Mainland' }, 'region', W.field.province);
  wrong({ region: '' }, 'region', W.field.province);
  wrong({ city: '' }, 'city', W.field.city);
  wrong({ city: 'x'.repeat(81) }, 'city', W.field.city);
  wrong({ tz: 'Mars/Olympus_Mons' }, 'tz', W.field.tz);
  wrong({ tz: undefined }, 'tz', W.field.tz);
  wrong({ agree: false }, 'agree', W.field.agree);
  wrong({ agree: 'true' }, 'agree', W.field.agree);
  wrong({ terms_version: '2026-01-01' }, 'terms_version', W.field.terms);
  wrong({ plan: 'starter' }, 'plan', W.field.plan);
  // The address.
  wrong({ slug: 'av' }, 'slug', W.field.slugLength);
  wrong({ slug: 'a'.repeat(41) }, 'slug', W.field.slugLength);
  wrong({ slug: undefined }, 'slug', W.field.slugLength);
  wrong({ slug: 'avery-' }, 'slug', W.field.slugShape);
  wrong({ slug: '-avery' }, 'slug', W.field.slugShape);
  wrong({ slug: 'avery chen' }, 'slug', W.field.slugShape);
  wrong({ slug: 'avery_chen' }, 'slug', W.field.slugShape);
  wrong({ slug: 'avery--chen' }, 'slug', W.field.slugHyphens);
  wrong({ slug: 'pool-x' }, 'slug', W.reserved);
  wrong({ slug: 'base-win-fans' }, 'slug', W.reserved);
  assert.ok(rules.checkSignup(form({ slug: 'xn--avery' }), at).errors.slug, 'a name in another alphabet');
  for (const slug of ['www', 'ops', 'demo', 'signup', 'pool', 'start', 'ready', 'elections', 'election', 'status', 'sample', 'basewin']) {
    wrong({ slug }, 'slug', W.reserved);
  }
  wrong({ slug: 'hq' }, 'slug', W.field.slugLength); // reserved too, but short first
  assert.equal(rules.checkSignup(form({ slug: '  Avery-For-Council ' }), at).data.slug, 'avery-for-council', 'lower-cased');
  // What is kept, as kept.
  const kept1 = rules.checkSignup(form({
    name: ' Avery\nChen\u2028 ', email: ' Avery.Chen@Example.ORG ', region: 'British Columbia', first_use: ['people', 'people', 'bogus', 'email', 'events', 'donations'],
    turnstile_token: 'x', preview: 'y', ga_client_id: '1.2', ga_session_id: '3', website: '', extra: 'dropped',
  }), at).data;
  assert.equal(kept1.name, 'Avery Chen');
  // Marks that turn the text's direction around are taken out, so a name
  // reads on the owner's page as it is.
  const turned = rules.checkSignup(form({ name: 'Avery \u202eneh\u202cC', org_name: '\u2067Avery\u2069 for \u202aCouncil\u202c', city: 'Sur\u202drey' }), at).data;
  assert.deepEqual([turned.name, turned.org_name, turned.city], ['Avery nehC', 'Avery for Council', 'Surrey']);
  assert.equal(kept1.email, 'avery.chen@example.org');
  assert.equal(kept1.region, 'BC');
  assert.equal(kept1.jurisdiction, 'bc-municipal');
  assert.deepEqual(kept1.first_use, ['people', 'email', 'events']);
  assert.deepEqual(Object.keys(kept1).sort(), ['city', 'country', 'election_date', 'email', 'first_use', 'jurisdiction', 'kind', 'level', 'name', 'office',
    'org_name', 'phone', 'region', 'slug', 'terms_version', 'tz', 'ward'], 'nothing else the form sent');
  for (const [region, code] of [['B.C.', 'BC'], ['bc', 'BC'], ['Colombie-Britannique', 'BC'], ['Québec', 'QC'], ['P.E.I.', 'PE'], ['Ontario', 'ON']]) {
    assert.equal(rules.checkSignup(form({ region }), at).data.region, code, region);
  }
  // B.C.'s rules: a B.C. election campaign only.
  assert.equal(rules.checkSignup(form({ region: 'ON' }), at).data.jurisdiction, 'none');
  assert.equal(rules.checkSignup(form({ country: 'US', region: 'WA' }), at).data.jurisdiction, 'none');
  for (const kind of ['organization', 'fundraising']) {
    const d = rules.checkSignup(form({ kind, office: 'Board', election_date: 'whenever' }), at).data;
    assert.equal(d.kind, kind);
    assert.equal(d.office, null, `${kind}: no office`);
    assert.equal(d.election_date, null, `${kind}: no election day`);
    assert.equal(d.jurisdiction, 'none', `${kind}: no B.C. limits`);
  }
  for (const kind of ['slate', 'nomination']) assert.equal(rules.checkSignup(form({ kind }), at).data.jurisdiction, 'bc-municipal', kind);
  // The level of the election sets the rules: federal anywhere in Canada, provincial and municipal in B.C. alone.
  assert.equal(kept1.level, null, 'a form that does not ask sends none, and B.C. is municipal as before');
  for (const [over, jurisdiction] of [
    [{ level: 'municipal' }, 'bc-municipal'], [{ level: 'provincial' }, 'bc-provincial'], [{ level: 'federal' }, 'federal'],
    [{ level: 'federal', region: 'ON' }, 'federal'], [{ level: 'provincial', region: 'ON' }, 'none'], [{ level: 'municipal', region: 'AB' }, 'none'],
    [{ level: 'federal', country: 'US', region: 'WA' }, 'none'], [{ level: 'federal', kind: 'organization' }, 'none'], [{ level: '' }, 'bc-municipal'],
  ]) {
    const d = rules.checkSignup(form(over), at).data;
    assert.equal(d.jurisdiction, jurisdiction, JSON.stringify(over));
    assert.equal(d.level, over.kind === 'organization' ? null : over.level || null, JSON.stringify(over));
  }
  assert.deepEqual(Object.keys(rules.checkSignup(form({ level: 'county' }), at).errors), ['level']);
  // A ward seat is a municipal election's only, and only when the box was ticked.
  assert.deepEqual([{ level: 'municipal', ward: true }, { level: 'municipal' }, { level: 'municipal', ward: 'yes' }, { level: 'provincial', ward: true }, { ward: true }]
    .map((x) => rules.checkSignup(form(x), at).data.ward), [true, false, false, false, false]);
  assert.equal(rules.checkSignup(form({ level: 'county', kind: 'organization' }), at).ok, true, 'no level to get wrong outside an election');

  assert.equal(rules.checkSignup(form({ office: '' }), at).data.office, null, 'the office may be left empty');
  assert.equal(rules.checkSignup(form({ plan: undefined, phone: '' }), at).ok, true, 'plan and phone may be left out');
  assert.equal(rules.checkSignup(form({ tz: 'america/vancouver' }), at).data.tz, 'America/Vancouver');

  // Over HTTP: 400, every field that is wrong.
  deskUp();
  await say();
  const r = await ask('POST', '/start/api/signup', { body: form({ slug: 'avery-', agree: false }) });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { ok: false, errors: { slug: W.field.slugShape, agree: W.field.agree } });
  // The box no person sees: a program filled it in. A person's answer, and nothing kept.
  const rows = await countRows();
  const calls = stand.calls.length;
  const bot = await ask('POST', '/start/api/signup', { body: form({ website: 'https://spam.example' }) });
  assert.equal(bot.status, 200);
  assert.deepEqual(bot.json, { ok: true, waitlist: true });
  assert.equal(await countRows(), rows);
  assert.equal(stand.calls.length, calls);
  // Closed: no sign-up at all, before anything is checked.
  await unsay();
  const closed = await ask('POST', '/start/api/signup', { body: form({ agree: false }) });
  assert.equal(closed.status, 403);
  assert.deepEqual(closed.json, { error: W.closed });
  assert.equal(await countRows(), rows);
});

test('the kinds, in the words and order of the demo’s chooser', () => {
  assert.deepEqual(rules.KINDS, ['candidate', 'slate', 'nomination', 'organization', 'fundraising']);
  assert.deepEqual([...new Set(rules.KINDS.map((k) => KIND_WORDS[k]))], DEMO_KINDS.map((k) => k.label));
  assert.deepEqual(rules.ELECTION_KINDS.map((k) => KIND_WORDS[k]), ['Election campaign', 'Election campaign', 'Election campaign']);
});

test('waitlist: kept, with nothing charged and no address held', async () => {
  deskUp();
  await say({ breaker: true });
  const calls = stand.calls.length;
  const f = form();
  const r = await ask('POST', '/start/api/signup', { body: f });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, waitlist: true }, 'no tokens, no payment page');
  assert.equal(stand.calls.length, calls, 'Stripe never asked');
  const rows = (await db.query('select * from start_signups where email = $1', [f.email])).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'waitlist');
  assert.equal(rows[0].stripe_session, null);
  assert.equal(await store.slugHeld(db, f.slug), false, 'the address is not held');
  assert.equal(rows[0].phone, null, 'no phone number is kept on the list');
  assert.ok(f.phone, 'though the form sent one');
  // The same again: still one row.
  await ask('POST', '/start/api/signup', { body: f });
  assert.equal((await db.query('select count(*)::int as n from start_signups where email = $1', [f.email])).rows[0].n, 1);
  // Open again: the address is anyone's.
  await say();
  const other = await signUp({ slug: f.slug });
  assert.ok(other.checkout_url);
});

test('the list: one row for an email address, whatever its capitals or the address asked for; no other row is touched', async () => {
  deskUp();
  const mine = async (email) => (await db.query(`select id, state, slug, org_name, phone from start_signups where lower(btrim(email)) = $1 order by created_at, id`, [email])).rows;
  // A sign-up under way with the same email: paying, and one already paid.
  await say();
  const paying = await signUp();
  const paid = await signUp({ email: paying.email });
  await db.query(`update start_signups set state = 'paid', paid_at = now() where id = $1`, [paid.id]);
  // Then no place: the same email joins the list.
  await say({ capacity: 0 });
  const join = (over) => ask('POST', '/start/api/signup', { body: form({ email: paying.email, ...over }) });
  assert.deepEqual((await join({ org_name: 'First try' })).json, { ok: true, waitlist: true });
  let rows = await mine(paying.email);
  assert.deepEqual(rows.map((r) => r.state), ['checkout', 'paid', 'waitlist']);
  const first = rows[2];
  // Again, for another address, typed in capitals and with spaces around it:
  // the earlier place goes, and the new one stands.
  assert.deepEqual((await join({ email: `  ${paying.email.toUpperCase()} `, org_name: 'Second try' })).json, { ok: true, waitlist: true });
  rows = await mine(paying.email);
  assert.deepEqual(rows.map((r) => [r.state, r.org_name]), [['checkout', 'Avery for Council'], ['paid', 'Avery for Council'], ['waitlist', 'Second try']]);
  assert.notEqual(rows[2].id, first.id);
  assert.notEqual(rows[2].slug, first.slug, 'the address asked for this time');
  assert.deepEqual(rows.slice(0, 2).map((r) => r.id), [paying.id, paid.id], 'the sign-ups under way are as they were');
  assert.ok(rows.slice(0, 2).every((r) => r.phone), 'and keep what they hold');
  // The place is the one first taken: sent again (by anyone who knows the
  // email, from anywhere), it keeps the day it was first made. Its 180 days
  // are never begun again, and the purge takes it on that day.
  const firstDay = new Date(Date.now() - 170 * DAY);
  await db.query('update start_signups set created_at = $2, updated_at = $2 where id = $1', [rows[2].id, firstDay]);
  assert.deepEqual((await join({ email: paying.email.toUpperCase(), org_name: 'Sent again' })).json, { ok: true, waitlist: true });
  let kept = (await db.query(`select id, org_name, created_at, updated_at from start_signups where state = 'waitlist' and lower(btrim(email)) = $1`, [paying.email])).rows;
  assert.deepEqual(kept.map((r) => [r.org_name, r.created_at.getTime()]), [['Sent again', firstDay.getTime()]], 'the words are the new ones, the day is the first one');
  assert.ok(kept[0].updated_at.getTime() > Date.now() - MINUTE, 'and it says when it was last sent');
  await store.purge(db, Date.now() + 9 * DAY);
  assert.equal((await mine(paying.email)).filter((r) => r.state === 'waitlist').length, 1, '179 days after the first: still there');
  await store.purge(db, Date.now() + 11 * DAY);
  assert.deepEqual((await mine(paying.email)).map((r) => r.state), ['checkout', 'paid'], '181 days after the first: gone, though it was sent again 11 days before');
  assert.deepEqual((await join({ org_name: 'Second try' })).json, { ok: true, waitlist: true });
  rows = await mine(paying.email);
  // A row kept before, with capitals in its email and others like it: all
  // of them go for the one new place, which keeps the earliest one's day.
  await db.query(`update start_signups set email = $2, created_at = $3 where id = $1`, [rows[2].id, `  ${paying.email.toUpperCase()}`, new Date(Date.now() - 5 * DAY)]);
  const d = rules.checkSignup(form({ email: paying.email }), Date.now()).data;
  await store.insertSignup(db, { ...d, id: store.newToken(16), state: 'waitlist', preview: false, status_hash: store.sha256hex('x'), claim_hash: store.sha256hex('x') });
  assert.equal((await mine(paying.email)).filter((r) => r.state === 'waitlist').length, 2);
  assert.deepEqual((await join({ org_name: 'Third try' })).json, { ok: true, waitlist: true });
  rows = await mine(paying.email);
  assert.deepEqual(rows.filter((r) => r.state !== 'waitlist').map((r) => [r.id, r.org_name]), [[paying.id, 'Avery for Council'], [paid.id, 'Avery for Council']]);
  const third = rows.filter((r) => r.state === 'waitlist');
  assert.deepEqual(third.map((r) => r.org_name), ['Third try']);
  kept = (await db.query(`select created_at from start_signups where id = $1`, [third[0].id])).rows;
  assert.ok(Math.abs(kept[0].created_at.getTime() - (Date.now() - 5 * DAY)) < MINUTE, 'the earliest day of the rows it replaced');
  // Another email is another place.
  const before = Number((await db.query(`select count(*)::int as n from start_signups where state = 'waitlist'`)).rows[0].n);
  assert.deepEqual((await join({ email: form().email })).json, { ok: true, waitlist: true });
  assert.equal(Number((await db.query(`select count(*)::int as n from start_signups where state = 'waitlist'`)).rows[0].n), before + 1);
});

test('the list holds 2,000 at the most: full, nothing is kept and the answer says so; an email already on it keeps its one place', async () => {
  deskUp();
  await say({ capacity: 0 });
  assert.equal(store.WAITLIST_MAX, 2000);
  assert.equal(W.waitlistFull, "The waiting list is full for now, so we didn't keep your details. Write to go@base.win to ask when there's room.");
  const listed = async () => Number((await db.query(`select count(*)::int as n from start_signups where state = 'waitlist'`)).rows[0].n);
  // Filled to one short of full, with rows of this run's own.
  const d = rules.checkSignup(form(), Date.now()).data;
  const fill = `fill-${RUN}`;
  await store.insertSignup(db, { ...d, id: store.newToken(16), state: 'waitlist', org_name: fill, preview: false, status_hash: store.sha256hex('x'), claim_hash: store.sha256hex('x') });
  await db.query(
    `insert into start_signups (id, state, slug, kind, org_name, country, city, tz, jurisdiction, name, email, first_use, terms_version, terms_at, status_hash, claim_hash)
     select 'fill-${RUN}-' || lpad(g::text, 8, '0'), 'waitlist', slug, kind, org_name, country, city, tz, jurisdiction, name, 'fill+${RUN}-' || g || '@example.org',
            first_use, terms_version, terms_at, status_hash, claim_hash
       from start_signups, generate_series(1, $2::int) g where org_name = $1 and state = 'waitlist' and id not like 'fill-%'`,
    [fill, store.WAITLIST_MAX - 1 - (await listed())],
  );
  assert.equal(await listed(), store.WAITLIST_MAX - 1);
  // The last place.
  const last = form();
  assert.deepEqual((await ask('POST', '/start/api/signup', { body: last })).json, { ok: true, waitlist: true });
  assert.equal(await listed(), store.WAITLIST_MAX);
  // Full: nothing kept, Stripe never asked, and the words are true.
  const rows = await countRows();
  const calls = stand.calls.length;
  const late = form();
  const r = await ask('POST', '/start/api/signup', { body: late });
  assert.equal(r.status, 409);
  assert.deepEqual(r.json, { error: W.waitlistFull });
  assert.equal(await countRows(), rows, 'nothing kept');
  assert.equal((await db.query('select 1 from start_signups where email = $1', [late.email])).rows.length, 0);
  assert.equal(stand.calls.length, calls);
  // Someone already on it signs up again: still their one place, and still full.
  assert.deepEqual((await ask('POST', '/start/api/signup', { body: form({ email: last.email, org_name: 'Again' }) })).json, { ok: true, waitlist: true });
  assert.equal(await listed(), store.WAITLIST_MAX);
  assert.deepEqual((await db.query(`select org_name from start_signups where email = $1`, [last.email])).rows, [{ org_name: 'Again' }]);
  // The list full and the day's new rows all taken: the answer is the one
  // that will still be true tomorrow, and an email already on the list
  // still keeps its one place (it is no new row).
  store._setCapsForTest({ pagesHour: Infinity, listDay: 0 });
  try {
    assert.deepEqual((await ask('POST', '/start/api/signup', { body: form() })).json, { error: W.waitlistFull });
    assert.deepEqual((await ask('POST', '/start/api/signup', { body: form({ email: last.email, org_name: 'Once more' }) })).json, { ok: true, waitlist: true });
    assert.deepEqual((await db.query(`select org_name from start_signups where email = $1`, [last.email])).rows, [{ org_name: 'Once more' }]);
  } finally {
    store._setCapsForTest({ pagesHour: Infinity, listDay: Infinity });
  }
  // A list holding more than it takes (a row put there by hand, or a lower
  // limit in a later release): someone on it who signs up again is never
  // told nothing was kept, and never loses the place they had.
  const extra = form();
  const dx = rules.checkSignup(extra, Date.now()).data;
  await store.insertSignup(db, { ...dx, id: store.newToken(16), state: 'waitlist', preview: false, status_hash: store.sha256hex('x'), claim_hash: store.sha256hex('x') });
  assert.equal(await listed(), store.WAITLIST_MAX + 1);
  const overFull = await ask('POST', '/start/api/signup', { body: form({ email: extra.email, org_name: 'Still here' }) });
  assert.deepEqual([overFull.status, overFull.json], [200, { ok: true, waitlist: true }]);
  assert.deepEqual((await db.query(`select org_name, phone from start_signups where email = $1`, [extra.email])).rows, [{ org_name: 'Still here', phone: null }]);
  assert.equal(await listed(), store.WAITLIST_MAX + 1);
  assert.equal((await ask('POST', '/start/api/signup', { body: form() })).status, 409, 'and no one new is taken');
  await db.query(`delete from start_signups where email = $1`, [extra.email]);
  // A place freed is a place to take.
  await db.query(`delete from start_signups where id = (select id from start_signups where org_name = $1 and state = 'waitlist' limit 1)`, [fill]);
  assert.deepEqual((await ask('POST', '/start/api/signup', { body: late })).json, { ok: true, waitlist: true });
  assert.equal((await ask('POST', '/start/api/signup', { body: form() })).status, 409, 'full again');
  // The form is still offered the list (it finds out when it is sent), and a
  // place to pay for is not the list's business.
  assert.equal((await ask('GET', '/start/api/config')).json.mode, 'waitlist');
  await say();
  assert.ok((await signUp()).checkout_url, 'open: a sign-up goes to its payment page, however full the list');
  await db.query(`delete from start_signups where org_name = $1 and state = 'waitlist'`, [fill]);
});

test('whether an address is free: held, named by the control centre, already in DNS', async () => {
  deskUp();
  await say();
  const free = slugOf();
  assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${free}`)).json, { ok: true, available: true, problem: null });
  const held = await signUp();
  assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${held.slug}`)).json, { ok: true, available: false, problem: W.taken });
  const named = slugOf();
  await say({ taken: [named.toUpperCase()] });
  assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${named}`)).json, { ok: true, available: false, problem: W.taken });
  assert.deepEqual((await ask('POST', '/start/api/signup', { body: form({ slug: named }) })).json, { ok: false, errors: { slug: W.taken } });
  assert.deepEqual((await ask('GET', '/start/api/check-name?slug=www')).json, { ok: true, available: false, problem: W.reserved });
  assert.deepEqual((await ask('GET', '/start/api/check-name?slug=ab')).json, { ok: true, available: false, problem: W.field.slugLength });
  assert.deepEqual((await ask('GET', '/start/api/check-name')).json, { ok: true, available: false, problem: W.field.slugLength });
  // As they type, in preview too (the page doesn't send the code here).
  await say({ mode: 'preview', code: PREVIEW_CODE });
  assert.equal((await ask('GET', `/start/api/check-name?slug=${slugOf()}`)).json.available, true);
  await say();

  // DNS: an A, AAAA or CNAME record for <slug>.base.win.
  for (const type of ['A', 'AAAA', 'CNAME']) {
    const inUse = slugOf();
    dnsAsked.length = 0;
    _setDnsForTest(async (name, t) => {
      dnsAsked.push(name);
      if (name === `${inUse}.base.win` && t === type) return [type === 'CNAME' ? 'somewhere.example.test' : '192.0.2.10'];
      throw dnsError(t === 'A' ? 'ENOTFOUND' : 'ENODATA');
    });
    assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${inUse}`)).json, { ok: true, available: false, problem: W.taken }, type);
    const r = await ask('POST', '/start/api/signup', { body: form({ slug: inUse }) });
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { ok: false, errors: { slug: W.taken } });
    const probes = dnsAsked.filter((name) => name !== `${inUse}.base.win`);
    assert.ok(probes.length > 0 && probes.every((name) => /^[a-z]{20}\.base\.win$/.test(name)), 'first, a made-up name of 20 letters');
  }
  // A wildcard: every name answers, so DNS can't tell and isn't counted.
  _setDnsForTest(async () => ['192.0.2.10']);
  assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${slugOf()}`)).json, { ok: true, available: true, problem: null });
  assert.ok((await signUp()).checkout_url);
  // No answer in time, or DNS failing: never a guess.
  const rows = await countRows();
  const calls = stand.calls.length;
  for (const [label, ask1, opts] of [
    ['no answer', () => new Promise(() => {}), { ms: 50 }],
    ['an error', async () => { throw dnsError('ESERVFAIL'); }, {}],
    ['refused', async () => { throw dnsError('EREFUSED'); }, {}],
  ]) {
    _setDnsForTest(ask1, opts);
    assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${slugOf()}`)).json, { ok: true, available: false, problem: W.check }, label);
    const r = await ask('POST', '/start/api/signup', { body: form() });
    assert.equal(r.status, 503, label);
    assert.deepEqual(r.json, { error: W.tryAgain });
  }
  assert.equal(await countRows(), rows, 'nothing kept');
  assert.equal(stand.calls.length, calls, 'Stripe never asked');
  _setDnsForTest(dnsNone);
});

test('a sign-up opens one payment page: exactly what Stripe is asked for, and the row as kept', async () => {
  deskUp();
  await say();
  const f = form({ email: `Avery.Chen+${RUN}@Example.ORG`, slug: `T${RUN}-Paid`, region: 'B.C.', first_use: ['website', 'donations', 'people', 'email'] });
  const slug = `t${RUN}-paid`;
  const t0 = Math.floor(Date.now() / 1000);
  const r = await ask('POST', '/start/api/signup', { body: f });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const { id, t, k, checkout_url: url } = r.json;
  assert.deepEqual(Object.keys(r.json).sort(), ['checkout_url', 'id', 'k', 'ok', 't']);
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.match(t, /^[A-Za-z0-9_-]{32}$/);
  assert.match(k, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(new Set([id, t, k]).size, 3);
  const call = stand.calls.findLast((c) => c.method === 'POST' && c.path === '/v1/checkout/sessions');
  assert.equal(call.headers['idempotency-key'], `signup-${id}`);
  assert.equal(call.headers.authorization, `Bearer ${LIVE_KEY}`);
  assert.match(call.headers['content-type'], /^application\/x-www-form-urlencoded/);
  const sent = Object.fromEntries(call.form);
  assert.equal([...call.form.keys()].length, Object.keys(sent).length, 'each field once');
  const expiresAt = Number(sent.expires_at);
  delete sent.expires_at;
  assert.ok(expiresAt >= t0 + 31 * 60 && expiresAt <= t0 + 31 * 60 + 5, 'open for 31 minutes: Stripe takes 30 at the least');
  assert.deepEqual(sent, {
    mode: 'payment',
    'payment_method_types[0]': 'card',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': '1900',
    'line_items[0][price_data][product_data][name]': 'base.win setup',
    'line_items[0][price_data][product_data][description]': `One-time setup of ${slug}.base.win`,
    'line_items[0][quantity]': '1',
    customer_email: `avery.chen+${RUN}@example.org`,
    client_reference_id: id,
    'metadata[signup_id]': id,
    'metadata[slug]': slug,
    'payment_intent_data[metadata][signup_id]': id,
    success_url: `https://base.win/start/status/?id=${id}&t=${t}`,
    cancel_url: `https://base.win/start/?cancelled=${id}`,
  });
  const session = [...stand.sessions.values()].find((s) => s.url === url);
  assert.ok(session, 'the payment page Stripe made');
  const row = (await db.query('select *, election_date::text as day from start_signups where id = $1', [id])).rows[0];
  assert.equal(row.state, 'checkout');
  assert.equal(row.stripe_session, session.id);
  assert.equal(row.slug, slug);
  assert.equal(row.email, `avery.chen+${RUN}@example.org`);
  assert.equal(row.region, 'BC');
  assert.equal(row.jurisdiction, 'bc-municipal');
  assert.equal(row.day, '2030-10-19');
  assert.deepEqual(row.first_use, ['website', 'donations', 'people']);
  assert.equal(row.terms_version, '2026-12-04');
  assert.ok(row.terms_at instanceof Date);
  assert.equal(row.preview, false);
  assert.equal(row.status_hash, store.sha256hex(t), 't is kept only as its hash');
  assert.equal(row.claim_hash, store.sha256hex(k), 'k is kept only as its hash');
  assert.equal(JSON.stringify(row).includes(t) || JSON.stringify(row).includes(k), false);
  assert.equal(await store.slugHeld(db, slug), true, 'held from here');

  // In preview, with its code: marked as a preview sign-up.
  await say({ mode: 'preview', code: PREVIEW_CODE });
  const p = await signUp({ preview: PREVIEW_CODE });
  assert.equal((await store.rowById(db, p.id)).preview, true);
  await say();
  // Two at once for one address: one is held, the other hears it is taken.
  const both = slugOf();
  const pair = await Promise.all([ask('POST', '/start/api/signup', { body: form({ slug: both }) }), ask('POST', '/start/api/signup', { body: form({ slug: both }) })]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 400]);
  assert.deepEqual(pair.find((x) => x.status === 400).json, { ok: false, errors: { slug: W.taken } });
});

test('Stripe says no, or isn’t reached: nothing charged, nothing kept, none of its words shown', async () => {
  deskUp();
  await say();
  const cases = [
    ['refused', () => { stand.failCreate = true; }],
    ['no payment page in its answer', () => { stand.badUrl = true; }],
    ['not reached', () => { process.env.STRIPE_API_BASE = 'http://127.0.0.1:9'; }],
  ];
  for (const [label, set] of cases) {
    deskUp();
    set();
    const f = form();
    const r = await ask('POST', '/start/api/signup', { body: f });
    stand.failCreate = false;
    stand.badUrl = false;
    assert.equal(r.status, 502, label);
    assert.deepEqual(r.json, { error: W.payDown }, label);
    assert.equal((await db.query('select count(*)::int as n from start_signups where email = $1', [f.email])).rows[0].n, 0, `${label}: the row is gone`);
    assert.equal(await store.slugHeld(db, f.slug), false, `${label}: the address is free`);
    deskUp();
    assert.ok((await signUp({ slug: f.slug, email: f.email })).checkout_url, `${label}: and can be had`);
  }
});

test('taking a place is one step: sign-ups that arrive together never share the last place', async () => {
  deskUp();
  await say({ capacity: (await store.holdingCount(db)) + 1 });
  const pages = stand.sessions.size;
  const forms = Array.from({ length: 5 }, () => form());
  const all = await Promise.all(forms.map((body) => ask('POST', '/start/api/signup', { body })));
  for (const r of all) assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(all.filter((r) => r.json.checkout_url).length, 1, 'one payment page');
  assert.equal(all.filter((r) => r.json.waitlist === true).length, 4, 'the others on the list, with nothing to pay');
  assert.equal(stand.sessions.size, pages + 1, 'one page opened at Stripe');
  const states = (await db.query('select state from start_signups where email = any($1) order by state', [forms.map((f) => f.email)])).rows.map((r) => r.state);
  assert.deepEqual(states, ['checkout', 'waitlist', 'waitlist', 'waitlist', 'waitlist']);
  // The place is taken in the database's own one step (store.js takePlace):
  // no place by then, the list, and nothing held.
  const late = form();
  const took = await store.takePlace(db, { ...rules.checkSignup(late, Date.now()).data, id: store.newToken(16), status_hash: store.sha256hex('t'), claim_hash: store.sha256hex('k') }, {});
  assert.deepEqual(took, { took: 'waitlist', preview: false });
  assert.equal(await store.slugHeld(db, late.slug), false);
  // A sign-up that heard there was no place when it came was asked nothing
  // about its address: it goes on the list even if a place has come free.
  await say();
  const heard = form();
  const asRow = (f) => ({ ...rules.checkSignup(f, Date.now()).data, id: store.newToken(16), status_hash: store.sha256hex('t'), claim_hash: store.sha256hex('k') });
  assert.deepEqual(await store.takePlace(db, asRow(heard), { list: true }), { took: 'waitlist', preview: false });
  assert.equal(await store.slugHeld(db, heard.slug), false);
  assert.deepEqual((await db.query('select state from start_signups where slug = $1', [heard.slug])).rows, [{ state: 'waitlist' }]);
  // With a place, and nothing heard before: the place, held as a payment page's.
  const free = form();
  assert.deepEqual(await store.takePlace(db, asRow(free), {}), { took: 'place', preview: false });
  assert.equal(await store.slugHeld(db, free.slug), true);
  assert.deepEqual(await store.takePlace(db, asRow(form({ slug: free.slug })), {}), { took: 'taken', preview: false }, 'its address is its own');
  await db.query(`delete from start_signups where slug = $1`, [free.slug]);
});

test('sign-ups that arrive together for one address: one takes it, the others hear it is taken, and one payment page is opened', async () => {
  deskUp();
  await say();
  const slug = slugOf();
  const pages = stand.sessions.size;
  const all = await Promise.all(Array.from({ length: 5 }, () => ask('POST', '/start/api/signup', { body: form({ slug }) })));
  assert.deepEqual(all.map((r) => r.status).sort(), [200, 400, 400, 400, 400]);
  for (const r of all.filter((x) => x.status === 400)) assert.deepEqual(r.json, { ok: false, errors: { slug: W.taken } });
  assert.equal(stand.sessions.size, pages + 1, 'one page opened');
  assert.deepEqual((await db.query('select state from start_signups where slug = $1', [slug])).rows, [{ state: 'checkout' }], 'one row kept');
});

test('an unpaid payment page holds a place for its first ten minutes; a payment made later is still honoured', async () => {
  deskUp();
  assert.equal(store.HOLD_MS, 10 * MINUTE);
  const before = await store.holdingCount(db);
  await say({ capacity: before + 1 });
  const a = await signUp();
  const mode = async () => (await ask('GET', '/start/api/config')).json.mode;
  const made = (ms) => db.query('update start_signups set created_at = $2 where id = $1', [a.id, new Date(Date.now() - ms)]);
  assert.equal(await store.holdingCount(db), before + 1);
  assert.equal(await mode(), 'waitlist', 'the last place is held');
  await made(9 * MINUTE);
  assert.equal(await mode(), 'waitlist', 'nine minutes on: still held');
  await made(11 * MINUTE);
  assert.equal(await store.holdingCount(db), before, 'eleven: no longer');
  assert.equal(await mode(), 'open');
  assert.equal((await store.rowById(db, a.id)).state, 'checkout', 'the page itself stays open');
  assert.equal(await store.slugHeld(db, a.slug), true, 'and its address stays its own');
  const b = await signUp();
  assert.ok(b.checkout_url, 'the place is someone else’s to take');
  // Paid after all: honoured, and it waits as paid.
  stand.pay(a.session);
  await stale(a);
  assert.equal((await poll(a)).state, 'paid');
  assert.equal(await store.holdingCount(db), before + 2, 'paid, it holds a place again');
});

test('open payment pages: two from one address at a time, counted in the database by a keyed mark, never the address', async () => {
  deskUp();
  await say();
  const from = (ip, over) => ask('POST', '/start/api/signup', { ip, body: form(over) });
  // An IPv6 line is its /64, whatever the rest of the address says.
  const a = await from('2001:db8:77:1::10');
  const b = await from('2001:db8:77:1:ffff:0:0:2');
  assert.deepEqual([a.status, b.status], [200, 200]);
  const pages = stand.sessions.size;
  const rows = await countRows();
  const third = await from('2001:db8:77:1:abcd::3');
  assert.equal(third.status, 429);
  // Said as it is: these pages close in about half an hour, not in a few minutes.
  assert.deepEqual(third.json, { error: W.pagesOpen });
  assert.equal(W.pagesOpen, 'Two sign-ups from your network are already waiting for payment. Finish one of them, or try again in half an hour.');
  const { PAGE_OPEN_S } = await import('../ext/start/stripe.js');
  assert.ok(PAGE_OPEN_S * 1000 <= 35 * MINUTE, 'a page is open about half an hour');
  assert.equal(stand.sessions.size, pages, 'no page opened');
  assert.equal(await countRows(), rows, 'nothing kept');
  assert.equal((await from('2001:db8:77:2::10')).status, 200, 'the line next door is not held back');
  // What a row keeps of where it came from: a mark made with this server's
  // key, the same for the whole line.
  const row = await store.rowById(db, a.json.id);
  assert.match(row.from_hash, /^[0-9a-f]{64}$/);
  assert.equal(row.from_hash, store.fromHash('2001:db8:77:1::10'));
  assert.equal(row.from_hash, (await store.rowById(db, b.json.id)).from_hash);
  assert.notEqual(row.from_hash, store.sha256hex('2001:db8:77:1::/64'), 'keyed: not a plain hash of the address');
  assert.notEqual(row.from_hash, store.fromHash('2001:db8:77:2::10'));
  assert.doesNotMatch(JSON.stringify(row), /2001:db8/i, 'never the address');
  process.env.BASE_TWO_STEP_KEY = NEW_SEAL_KEY;
  assert.notEqual(store.fromHash('2001:db8:77:1::10'), row.from_hash, 'another key, another mark');
  delete process.env.BASE_TWO_STEP_KEY;
  assert.equal(store.fromHash('2001:db8:77:1::10'), null, 'no key, no mark');
  deskUp();
  for (const [ip, line] of [['203.0.113.9', '203.0.113.9'], ['::ffff:203.0.113.9', '203.0.113.9'], ['2001:DB8:77:1:0:0:0:1', '2001:db8:77:1::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'], ['[2001:db8:1:2:3:4:5:6]', '2001:db8:1:2::/64'], ['fe80::1%eth0', 'fe80:0:0:0::/64'], ['local', 'local'], ['not:an:address', 'not:an:address']]) {
    assert.equal(store.lineOf(ip), line, ip);
  }
  // Counted from the rows, so it holds across a restart; a page closed is no longer counted.
  assert.equal(store.OPEN_PAGES_MAX, 2);
  assert.equal((await ask('POST', '/start/api/cancel', { body: { id: a.json.id, t: a.json.t } })).json.state, 'cancelled');
  const next = await from('2001:db8:77:1::99');
  assert.equal(next.status, 200, JSON.stringify(next.json));
  // An IPv4 address counts whole.
  assert.equal((await from('198.51.100.20')).status, 200);
  assert.equal((await from('198.51.100.20')).status, 200);
  assert.equal((await from('198.51.100.20')).status, 429);
  assert.equal((await from('198.51.100.21')).status, 200);
  // The mark goes the moment the page is no longer open: cancelled, expired or paid.
  assert.equal((await store.rowById(db, a.json.id)).from_hash, null, 'cancelled: blanked');
  const sessionOf = async (r) => (await store.rowById(db, r.json.id)).stripe_session;
  stand.pay(await sessionOf(b));
  await stale(b.json);
  assert.equal((await poll(b.json)).state, 'paid');
  assert.equal((await store.rowById(db, b.json.id)).from_hash, null, 'paid: blanked');
  stand.expire(await sessionOf(next));
  await stale(next.json);
  assert.equal((await poll(next.json)).state, 'expired');
  assert.equal((await store.rowById(db, next.json.id)).from_hash, null, 'expired: blanked');
  // And the purge blanks any that was missed, never an open page's.
  const open = (await db.query(`select id, from_hash from start_signups where state = 'checkout' and from_hash is not null limit 1`)).rows[0];
  await db.query('update start_signups set from_hash = $2 where id = $1', [a.json.id, row.from_hash]);
  await store.purge(db);
  assert.equal((await store.rowById(db, a.json.id)).from_hash, null, 'missed: blanked by the purge');
  assert.equal((await store.rowById(db, open.id)).from_hash, open.from_hash, 'open: kept');
});

test('from everyone together: so many payment pages opened in an hour, then the list; so many rows on the list in a day, then none', async () => {
  deskUp();
  await say();
  assert.deepEqual([store.PAGES_HOUR_MAX, store.LIST_DAY_MAX], [60, 500]);
  const HOUR = 60 * MINUTE;
  const opened = async () => Number((await db.query(`select count(*)::int as n from start_signups where state <> 'waitlist' and created_at > $1`, [new Date(Date.now() - HOUR)])).rows[0].n);
  const listed = async () => Number((await db.query(`select count(*)::int as n from start_signups where state = 'waitlist' and created_at > $1`, [new Date(Date.now() - 24 * HOUR)])).rows[0].n);
  try {
    // Two more pages may be opened this hour, each from another address.
    store._setCapsForTest({ pagesHour: (await opened()) + 2, listDay: (await listed()) + 2 });
    const a = await signUp();
    const b = await signUp();
    assert.ok(a.checkout_url && b.checkout_url);
    // The next, from anywhere: the list, with nothing to pay and no address held.
    const pages = stand.sessions.size;
    const third = form();
    let r = await ask('POST', '/start/api/signup', { body: third });
    assert.deepEqual([r.status, r.json], [200, { ok: true, waitlist: true }]);
    assert.equal(stand.sessions.size, pages, 'no page opened');
    assert.equal(await store.slugHeld(db, third.slug), false);
    // A page that was closed, or paid, still counts as one opened this hour.
    assert.equal((await ask('POST', '/start/api/cancel', { body: { id: a.id, t: a.t } })).json.state, 'cancelled');
    r = await ask('POST', '/start/api/signup', { body: form() });
    assert.deepEqual(r.json, { ok: true, waitlist: true });
    // One opened over an hour ago no longer counts.
    await db.query('update start_signups set created_at = $2 where id = $1', [b.id, new Date(Date.now() - HOUR - 1000)]);
    const c = await signUp();
    assert.ok(c.checkout_url);
    // The list has taken its two for the day: the next is told so, in plain
    // words, and nothing is kept.
    const rows = await countRows();
    r = await ask('POST', '/start/api/signup', { body: form() });
    assert.equal(r.status, 429);
    assert.deepEqual(r.json, { error: W.listFull });
    assert.equal(W.listFull, 'The waiting list is full for today. Please try again tomorrow.');
    assert.equal(await countRows(), rows, 'nothing kept');
    // So is one that came while the desk had no place.
    await say({ capacity: 0 });
    r = await ask('POST', '/start/api/signup', { body: form() });
    assert.deepEqual([r.status, r.json], [429, { error: W.listFull }]);
    assert.equal(await countRows(), rows);
    // A row put on the list over a day ago no longer counts.
    await db.query(`update start_signups set created_at = $2 where state = 'waitlist' and email = $1`, [third.email, new Date(Date.now() - 24 * HOUR - 1000)]);
    r = await ask('POST', '/start/api/signup', { body: form() });
    assert.deepEqual([r.status, r.json], [200, { ok: true, waitlist: true }]);
  } finally {
    store._setCapsForTest({ pagesHour: Infinity, listDay: Infinity });
  }
});

test('an email or an address typed again opens nobody else’s sign-up: only the browser holding its id and token replaces its own page', async () => {
  deskUp();
  await say();
  const a = await signUp();
  const closes = (s) => sessionCalls('POST', `/v1/checkout/sessions/${s.session}/expire`);
  const post = (body) => ask('POST', '/start/api/signup', { body });
  const same = () => form({ email: a.email, slug: a.slug });
  const other = await signUp();
  // The same email and address from anyone else: the address is taken, and
  // the page that holds it stays open.
  for (const [label, earlier] of [['nothing more', undefined], ['its id alone', { id: a.id }], ['its id and another sign-up’s token', { id: a.id, t: other.t }],
    ['its id and its other token', { id: a.id, t: a.k }], ['its id and a token cut short', { id: a.id, t: a.t.slice(0, -1) }], ['not a sign-up', 'x'], ['a list', [a.id, a.t]]]) {
    const r = await post({ ...same(), ...(earlier === undefined ? {} : { earlier }) });
    assert.equal(r.status, 400, label);
    assert.deepEqual(r.json, { ok: false, errors: { slug: W.taken } }, label);
  }
  assert.equal(closes(a), 0, 'never closed');
  assert.equal((await store.rowById(db, a.id)).state, 'checkout');
  // The same email on other addresses, from other places: not counted by the email.
  for (let i = 0; i < 3; i++) assert.equal((await post(form({ email: a.email.toUpperCase() }))).status, 200, 'an email is no limit on anyone');
  // The browser that made it sends its id and token: its page is closed at
  // Stripe first, then replaced.
  const again = await post({ ...same(), earlier: { id: a.id, t: a.t } });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.notEqual(again.json.id, a.id);
  assert.equal(closes(a), 1, 'closed at Stripe');
  assert.equal((await store.rowById(db, a.id)).state, 'cancelled');
  assert.equal((await store.rowById(db, again.json.id)).state, 'checkout');
  assert.equal((await store.rowById(db, other.id)).state, 'checkout', 'another sign-up is untouched');
  const old = await poll(a);
  assert.deepEqual([old.state, old.message], ['cancelled', W.cancelled]);
  const b = { ...again.json, session: (await store.rowById(db, again.json.id)).stripe_session };
  // If Stripe can't close it, no second page is opened.
  stand.failExpire = true;
  const pages = stand.sessions.size;
  const stuck = await post({ ...same(), earlier: { id: b.id, t: b.t } });
  stand.failExpire = false;
  assert.equal(stuck.status, 502);
  assert.deepEqual(stuck.json, { error: W.payDown });
  assert.equal(stand.sessions.size, pages);
  assert.equal((await store.rowById(db, b.id)).state, 'checkout', 'the open page stands');
  // Another address this time: the earlier page is closed all the same, so
  // one browser has one page open.
  const moved = await post({ ...form({ email: a.email }), earlier: { id: b.id, t: b.t } });
  assert.equal(moved.status, 200);
  assert.equal((await store.rowById(db, b.id)).state, 'cancelled');
  assert.equal(await store.slugHeld(db, a.slug), false, 'its first address is free again');
  // Paid in the meantime: honoured, no second page, and the form is told to go to its progress.
  const m = { ...moved.json, session: (await store.rowById(db, moved.json.id)).stripe_session };
  stand.pay(m.session);
  const count = stand.sessions.size;
  const paid = await post({ ...form({ email: a.email }), earlier: { id: m.id, t: m.t } });
  assert.equal(paid.status, 200);
  assert.deepEqual(paid.json, { ok: true, paid: true });
  assert.equal(stand.sessions.size, count, 'no second page');
  assert.equal((await store.rowById(db, m.id)).state, 'paid');
  // An earlier sign-up that is over changes nothing.
  assert.equal((await post({ ...form(), earlier: { id: a.id, t: a.t } })).status, 200);
});

test('progress: only with its own t, compared whole', async () => {
  deskUp();
  await say();
  const a = await signUp();
  const b = await signUp();
  const r = await ask('GET', `/start/api/status?id=${a.id}&t=${a.t}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, {
    ok: true, state: 'checkout', address: `${a.slug}.base.win`,
    steps: ['Payment received', 'Your own server', 'Your workspace is set up', `${a.slug}.base.win connected`],
    step: 0, link_ready: false, message: null, email: null,
  });
  assert.deepEqual(steps(a.slug), r.json.steps);
  const flipped = `${a.t.slice(0, -1)}${a.t.endsWith('A') ? 'B' : 'A'}`;
  for (const query of [`id=${a.id}&t=${flipped}`, `id=${a.id}&t=${b.t}`, `id=${a.id}&t=${a.k}`, `id=${b.id}&t=${a.t}`, `id=${a.id}`, `id=${a.id}&t=`, `t=${a.t}`,
    `id=${a.id}&t=${a.t}x`, `id=${store.newToken(16)}&t=${a.t}`]) {
    const wrong = await ask('GET', `/start/api/status?${query}`);
    assert.equal(wrong.status, 404, query);
    assert.deepEqual(wrong.json, { error: W.notFound });
  }
});

test('what Stripe says became of a payment: paid, held for review, or expired', async () => {
  deskUp();
  await say();
  // Paid, with a normal card: paid.
  const p = await signUp();
  stand.pay(p.session);
  await stale(p);
  let st = await poll(p);
  assert.deepEqual([st.state, st.step, st.message], ['paid', 1, null]);
  let row = await store.rowById(db, p.id);
  assert.deepEqual([row.risk, row.livemode, row.review_why], ['normal', true, null]);
  assert.ok(row.paid_at instanceof Date);
  const read = stand.calls.findLast((c) => c.method === 'GET' && c.path === `/v1/checkout/sessions/${p.session}`);
  assert.equal(new URLSearchParams(read.query).get('expand[]'), 'payment_intent.latest_charge');
  assert.equal(read.headers.authorization, `Bearer ${LIVE_KEY}`);
  // Held for the owner to look at first.
  const held = [
    ['card risk: elevated', {}, { risk: 'elevated' }],
    ['card risk: highest', {}, { risk: 'highest' }],
    ['card risk: not given', {}, { charge: false }],
    ['a test payment', {}, { livemode: false }],
    ['the name has: gov, official, elections', { slug: `gov-${RUN}-${++n}`, org_name: 'Official Elections Office' }, {}],
    ['the name has: base-win, support', { org_name: 'Base Win Support Team' }, {}],
    ['the name has: paypal, login', { slug: `my-pay-pal-log-in-${RUN}` }, {}],
    ['the name has: paypal, support', { slug: `paypalsupport${RUN}` }, {}],
    ['the name has: apple, support', { org_name: 'AppleSupport Desk' }, {}],
    // An election office's or a government's name run together with a place.
    ['the name has: elections', { slug: `electionsbc${RUN}` }, {}],
    ['the name has: gov', { slug: `bcgov${RUN}` }, {}],
    ['card risk: elevated; a test payment; the name has: bank', { org_name: 'Friends of the Community Bank' }, { risk: 'elevated', livemode: false }],
  ];
  for (const [why, over, paid] of held) {
    const s = await signUp(over);
    stand.pay(s.session, paid);
    await stale(s);
    st = await poll(s);
    assert.deepEqual([st.state, st.step, st.message], ['review', 1, W.review], why);
    assert.equal((await store.rowById(db, s.id)).review_why, why);
  }
  // Run together or spelled apart, the same words count; a piece of an
  // ordinary word never does, but these four brands count anywhere.
  assert.deepEqual(rules.reviewHits('paypalsupport', 'googlelogin2026'), ['paypal', 'support', 'google', 'login']);
  assert.deepEqual(rules.reviewHits('mygooglesite', 'Sign In Bank', 'Microsofts', 'basewins'), ['google', 'signin', 'bank', 'microsoft', 'base-win']);
  for (const plain of ['Governor', 'Governance', 'Friends of Govan', 'Supporters', 'Stars and Stripes', 'Applegate', 'pineapple', 'grapple', 'Secured',
    'petition-signing', 'Designing Futures', 'Fairbanks', 'Riverbank Neighbours', 'Nongovernmental Alliance', 'Logistics Club']) {
    assert.deepEqual(rules.reviewHits(plain), [], plain);
  }
  // An address is most often one word: an election office's, a
  // government's or a sign-in page's name run together with a place still
  // counts. These count anywhere in a word; gov, government and signin at
  // its end.
  for (const [name, hits] of [['electionsbc', ['elections']], ['electionscanada', ['elections']], ['surreyelections', ['elections']],
    ['officialsurrey', ['official']], ['officials', ['official']], ['citylogin', ['login']], ['verifyaccount', ['verify']],
    ['bcgov', ['gov']], ['surreygov2026', ['gov']], ['bcgovernment', ['government']], ['mysignin', ['signin']]]) {
    assert.deepEqual(rules.reviewHits(name), hits, name);
  }
  // Ordinary words in a campaign's name are just that.
  for (const over of [{ org_name: 'Surrey Party for the Election', slug: `party-${RUN}-${++n}` }, { org_name: 'Applegate for Governor' }, { org_name: 'Secured Futures Election Slate' },
    { org_name: 'Supporters of the Stars and Stripes' }]) {
    const s = await signUp(over);
    stand.pay(s.session);
    await stale(s);
    assert.equal((await poll(s)).state, 'paid', over.org_name);
  }
  // Expired unpaid: the address is free again.
  const x = await signUp();
  stand.expire(x.session);
  await stale(x);
  st = await poll(x);
  assert.deepEqual([st.state, st.step, st.message], ['expired', 0, W.expired]);
  assert.equal(await store.slugHeld(db, x.slug), false);
  assert.ok((await signUp({ slug: x.slug })).checkout_url, 'and can be had');
  // Still open: as it was, and Stripe is asked at most once in 5 s however often the page asks.
  const o = await signUp();
  const reads = () => sessionCalls('GET', `/v1/checkout/sessions/${o.session}`);
  assert.equal((await poll(o)).state, 'checkout');
  assert.equal(reads(), 0, 'just made: not asked yet');
  await stale(o);
  assert.equal((await poll(o)).state, 'checkout');
  assert.equal(reads(), 1);
  await poll(o);
  await poll(o);
  assert.equal(reads(), 1, 'not again within 5 s');
  // Stripe not reached: the progress still answers, and nothing changes.
  stand.failRead = true;
  await stale(o);
  st = await poll(o);
  stand.failRead = false;
  assert.equal(st.state, 'checkout');
  // Paid after the page was left (the tab closed): seen at the next look.
  const late = await signUp();
  stand.pay(late.session);
  await stale(late);
  assert.equal((await poll(late)).state, 'paid');
  // A sign-up whose payment page never opened can't be paid: expired after a minute.
  const id = store.newToken(16);
  const at = Date.now();
  await store.insertSignup(db, { ...rules.checkSignup(form(), at).data, id, state: 'checkout', preview: false, status_hash: store.sha256hex('t'), claim_hash: store.sha256hex('k') }, at - 2 * MINUTE);
  assert.equal((await store.refresh(db, await store.rowById(db, id))).state, 'expired');
  const fresh = store.newToken(16);
  await store.insertSignup(db, { ...rules.checkSignup(form(), at).data, id: fresh, state: 'checkout', preview: false, status_hash: store.sha256hex('t'), claim_hash: store.sha256hex('k') }, at);
  assert.equal((await store.refresh(db, await store.rowById(db, fresh))).state, 'checkout', 'not while it may still be opening');
});

test('cancel: cancelled only once Stripe says the page is closed; a payment that went through is honoured', async () => {
  deskUp();
  await say();
  const c1 = await signUp();
  let r = await ask('POST', '/start/api/cancel', { body: { id: c1.id, t: c1.t } });
  assert.deepEqual(r.json, { ok: true, state: 'cancelled' });
  assert.equal(stand.sessions.get(c1.session).status, 'expired', 'closed at Stripe');
  assert.equal(await store.slugHeld(db, c1.slug), false, 'the address is free');
  assert.equal((await poll(c1)).message, W.cancelled);
  r = await ask('POST', '/start/api/cancel', { body: { id: c1.id, t: c1.t } });
  assert.deepEqual(r.json, { ok: true, state: 'cancelled' }, 'again: as it is');
  assert.equal(sessionCalls('POST', `/v1/checkout/sessions/${c1.session}/expire`), 1, 'Stripe asked once');
  // Paid before the cancel came: paid.
  const c2 = await signUp();
  stand.pay(c2.session);
  r = await ask('POST', '/start/api/cancel', { body: { id: c2.id, t: c2.t } });
  assert.deepEqual(r.json, { ok: true, state: 'paid' });
  assert.equal(await store.slugHeld(db, c2.slug), true);
  // Stripe not reached: as it was, and the address still held.
  const c3 = await signUp();
  stand.failExpire = true;
  stand.failRead = true;
  r = await ask('POST', '/start/api/cancel', { body: { id: c3.id, t: c3.t } });
  stand.failExpire = false;
  stand.failRead = false;
  assert.deepEqual(r.json, { ok: true, state: 'checkout' });
  assert.equal(await store.slugHeld(db, c3.slug), true, 'never let go until Stripe says so');
  // Expired already at Stripe: expired, not cancelled.
  const c4 = await signUp();
  stand.expire(c4.session);
  assert.deepEqual((await ask('POST', '/start/api/cancel', { body: { id: c4.id, t: c4.t } })).json, { ok: true, state: 'expired' });
  // Only with its own t.
  for (const body of [{ id: c3.id, t: c2.t }, { id: c3.id, k: c3.k }, { id: c3.id, t: c3.k }, { t: c3.t }, { id: [c3.id], t: c3.t }]) {
    const wrong = await ask('POST', '/start/api/cancel', { body });
    assert.equal(wrong.status, 404, JSON.stringify(body));
    assert.deepEqual(wrong.json, { error: W.notFound });
  }
  assert.equal((await store.rowById(db, c3.id)).state, 'checkout');
});

test('the first sign-in link: only to the browser holding t and k; the temporary address, then its own', async () => {
  deskUp();
  await say();
  const s = await signUp();
  const other = await signUp();
  stand.pay(s.session);
  await stale(s);
  assert.equal((await poll(s)).state, 'paid');
  const both = { id: s.id, t: s.t, k: s.k };
  let r = await ask('POST', '/start/api/link', { body: both });
  assert.equal(r.status, 404, 'no link yet');
  assert.deepEqual(r.json, { error: W.noLink });
  // What the control centre's report leaves (a later change; here, the row as it would be).
  const token = store.newToken(32);
  const temp = 'https://pool-a1b2c3.example.test';
  await db.query(
    `update start_signups set state = 'claimed', claimed_at = $2, link_sealed = $3, link_expires_at = $4, temp_origin = $5, live_origin = $6 where id = $1`,
    [s.id, new Date(), store.seal(token), new Date(Date.now() + 7 * DAY), temp, `https://${s.slug}.base.win`],
  );
  let st = await poll(s);
  assert.deepEqual([st.state, st.step, st.link_ready, st.message], ['claimed', 3, true, null]);
  for (const body of [{ id: s.id, t: s.t }, { id: s.id, k: s.k }, { id: s.id, t: s.t, k: other.k }, { id: s.id, t: other.t, k: s.k },
    { id: other.id, t: s.t, k: s.k }, { t: s.t, k: s.k }, { id: s.id, t: s.k, k: s.t }]) {
    r = await ask('POST', '/start/api/link', { body });
    assert.equal(r.status, 404, JSON.stringify(Object.keys(body)));
    assert.deepEqual(r.json, { error: W.noLink });
  }
  assert.equal((await store.rowById(db, s.id)).link_read_at, null, 'not read by any of those');
  r = await ask('POST', '/start/api/link', { body: both });
  assert.equal(r.status, 200);
  // emailed: this server sends no email here, so the page that holds the
  // key keeps it (the page is then the only way to a later link).
  assert.deepEqual(r.json, { ok: true, url: `${temp}/reset#t=${token}`, temporary: true, emailed: false });
  const firstRead = (await store.rowById(db, s.id)).link_read_at;
  assert.ok(firstRead instanceof Date);
  // Handed over once: asked for again, the browser that holds both tokens
  // hears it has gone out, and where to turn; anyone else hears what they
  // did before. The progress page says the same, and offers no button.
  r = await ask('POST', '/start/api/link', { body: both });
  assert.equal(r.status, 410);
  assert.deepEqual(r.json, { error: W.linkGivenNoEmail });
  assert.equal(W.linkGivenNoEmail, 'Your link was already handed over on this page. If you still need one, write to go@base.win for a new one.');
  assert.equal(W.linkGiven, 'Your link was already handed over on this page. If you still need it, use the link we emailed you, or write to go@base.win for a new one.');
  assert.deepEqual((await ask('POST', '/start/api/link', { body: { id: s.id, t: s.t, k: other.k } })).json, { error: W.noLink });
  assert.equal((await store.rowById(db, s.id)).link_read_at.getTime(), firstRead.getTime(), 'read the first time only');
  st = await poll(s);
  assert.deepEqual([st.state, st.step, st.link_ready, st.message], ['claimed', 3, false, W.linkGivenNoEmail]);
  // Asked for twice at once: one answer carries it.
  await db.query('update start_signups set link_read_at = null where id = $1', [s.id]);
  const together = await Promise.all([1, 2, 3].map(() => ask('POST', '/start/api/link', { body: both })));
  assert.deepEqual(together.map((x) => x.status).sort(), [200, 410, 410]);
  // A new link takes the place of this one between the desk's two steps
  // (it reads the row, then marks the link read): none was handed over, so
  // the answer never says one was, and asked again the new link is given.
  await db.query('update start_signups set link_read_at = null where id = $1', [s.id]);
  const token2 = store.newToken(32);
  const query = db.query;
  db.query = async (sql, ...more) => {
    if (/set link_read_at = \$2 where id = \$1 and link_read_at is null and link_sealed = \$3/.test(sql)) {
      db.query = query;
      await db.query('update start_signups set link_sealed = $2 where id = $1', [s.id, store.seal(token2)]);
    }
    return query.call(db, sql, ...more);
  };
  r = await ask('POST', '/start/api/link', { body: both });
  db.query = query;
  assert.deepEqual([r.status, r.json], [404, { error: W.noLink }], 'not "handed over": nothing was');
  assert.equal((await store.rowById(db, s.id)).link_read_at, null);
  r = await ask('POST', '/start/api/link', { body: both });
  assert.deepEqual([r.status, r.json.url], [200, `${temp}/reset#t=${token2}`]);
  await db.query('update start_signups set link_sealed = $2 where id = $1', [s.id, store.seal(token)]);
  // Live, with a link not handed over yet (a new one from the control
  // centre, which starts unread): its own address, once.
  await db.query(`update start_signups set state = 'live', live_at = $2, link_read_at = null where id = $1`, [s.id, new Date()]);
  st = await poll(s);
  assert.deepEqual([st.state, st.step, st.link_ready, st.message], ['live', 4, true, null]);
  r = await ask('POST', '/start/api/link', { body: both });
  assert.deepEqual(r.json, { ok: true, url: `https://${s.slug}.base.win/reset#t=${token}`, temporary: false, emailed: false });
  assert.equal((await ask('POST', '/start/api/link', { body: both })).status, 410);
  assert.equal((await poll(s)).link_ready, false);
  // "Handed over" is said only of a sign-up that is set up or live. One
  // that stopped or was refused after its link went out has no link, and
  // hears what anyone with no link hears: never to use an emailed one.
  for (const state of ['problem', 'refused']) {
    await db.query('update start_signups set state = $2 where id = $1', [s.id, state]);
    r = await ask('POST', '/start/api/link', { body: both });
    assert.deepEqual([r.status, r.json], [404, { error: W.noLink }], state);
  }
  await db.query(`update start_signups set state = 'live' where id = $1`, [s.id]);
  assert.equal((await ask('POST', '/start/api/link', { body: both })).status, 410);
  await db.query('update start_signups set link_read_at = null where id = $1', [s.id]);
  // Past its time, or changed: no link.
  await db.query('update start_signups set link_expires_at = $2 where id = $1', [s.id, new Date(Date.now() - 1000)]);
  assert.equal((await poll(s)).link_ready, false);
  assert.equal((await ask('POST', '/start/api/link', { body: both })).status, 404);
  const sealed = store.seal(token);
  const [iv, ct, tag] = sealed.split('.');
  const changed = `${iv}.${ct.slice(0, -2)}${ct.endsWith('AA') ? 'BA' : 'AA'}.${tag}`;
  await db.query('update start_signups set link_expires_at = null, link_sealed = $2 where id = $1', [s.id, changed]);
  assert.equal((await ask('POST', '/start/api/link', { body: both })).status, 404);
});

test('sealing: aes-256-gcm under BASE_TWO_STEP_KEY, iv.ct.tag; the first key seals, any opens', () => {
  deskUp();
  const sealed = store.seal('the-link-token');
  const parts = sealed.split('.');
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p)));
  assert.equal(Buffer.from(parts[0], 'base64url').length, 12, 'a 12-byte iv');
  assert.equal(Buffer.from(parts[2], 'base64url').length, 16, 'the whole tag');
  assert.equal(store.unseal(sealed), 'the-link-token');
  assert.notEqual(store.seal('the-link-token'), sealed, 'a new iv each time');
  const otherTag = Buffer.from(parts[2], 'base64url');
  otherTag[0] ^= 1;
  assert.equal(store.unseal(`${parts[0]}.${parts[1]}.${otherTag.toString('base64url')}`), null, 'changed');
  assert.equal(store.unseal(`${parts[0]}.${parts[1]}.${parts[2].slice(0, 10)}`), null, 'a short tag');
  assert.equal(store.unseal(`${sealed}.more`), null);
  assert.equal(store.unseal(''), null);
  // A new key rolled in first: what the old one sealed still opens; the new one seals.
  process.env.BASE_TWO_STEP_KEY = `${NEW_SEAL_KEY},${SEAL_KEY}`;
  assert.equal(store.unseal(sealed), 'the-link-token');
  const sealedNew = store.seal('next');
  process.env.BASE_TWO_STEP_KEY = SEAL_KEY;
  assert.equal(store.unseal(sealedNew), null, 'sealed under the new key');
  process.env.BASE_TWO_STEP_KEY = NEW_SEAL_KEY;
  assert.equal(store.unseal(sealedNew), 'next');
  assert.equal(store.unseal(sealed), null, 'the old key gone');
  delete process.env.BASE_TWO_STEP_KEY;
  assert.equal(store.sealReady(), false);
  assert.throws(() => store.seal('x'));
  assert.equal(store.unseal(sealed), null);
});

test('purge: phones, sealed links and old rows go on time', async () => {
  deskUp();
  const at = Date.now();
  const put = async (state, when) => {
    const id = store.newToken(16);
    const d = rules.checkSignup(form(), at).data;
    await store.insertSignup(db, { ...d, id, state, preview: false, status_hash: store.sha256hex(id), claim_hash: store.sha256hex(id) }, at - 400 * DAY);
    const cols = Object.keys(when);
    await db.query(`update start_signups set link_sealed = 'sealed', ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1`, [id, ...cols.map((c) => when[c])]);
    return id;
  };
  const ago = (ms) => new Date(at - ms);
  const ids = {
    live31: await put('live', { live_at: ago(31 * DAY), updated_at: ago(DAY) }),
    live29: await put('live', { live_at: ago(29 * DAY) }),
    refused31: await put('refused', { updated_at: ago(31 * DAY) }),
    refused29: await put('refused', { updated_at: ago(29 * DAY) }),
    expired29: await put('expired', { updated_at: ago(29 * DAY) }),
    expired31: await put('expired', { updated_at: ago(31 * DAY) }),
    cancelled31: await put('cancelled', { updated_at: ago(31 * DAY) }),
    cancelled29: await put('cancelled', { updated_at: ago(29 * DAY) }),
    waitlist181: await put('waitlist', { created_at: ago(181 * DAY) }),
    waitlist179: await put('waitlist', { created_at: ago(179 * DAY) }),
    read61m: await put('claimed', { link_read_at: ago(61 * MINUTE), updated_at: ago(400 * DAY) }),
    read59m: await put('claimed', { link_read_at: ago(59 * MINUTE) }),
    liveUnread25h: await put('live', { live_at: ago(25 * 60 * MINUTE) }),
    liveUnread23h: await put('live', { live_at: ago(23 * 60 * MINUTE) }),
    paidOld: await put('paid', { updated_at: ago(400 * DAY) }),
    reviewOld: await put('review', { updated_at: ago(400 * DAY) }),
    // A sign-up that stopped part-way and never moved again, in every state
    // one can rest in: 31 days after it last changed, and 29.
    ...Object.fromEntries(await Promise.all(['checkout', 'paid', 'review', 'claiming', 'claimed', 'problem'].flatMap((state) => [31, 29].map(
      async (days) => [`${state}${days}`, await put(state, { updated_at: ago(days * DAY) })],
    )))),
    // Handed out for set-up and never reported: each hand-out changes the
    // row (ops.js), so its 30 days run from its payment. One paid 31 days
    // ago and handed out a moment ago keeps no phone; one paid 29 days ago
    // does, as does one with no payment time that changed 29 days ago.
    claimingHanded31: await put('claiming', { paid_at: ago(31 * DAY), updated_at: ago(1000) }),
    claimingHanded29: await put('claiming', { paid_at: ago(29 * DAY), updated_at: ago(1000) }),
    // Live long after it was last changed (a new link, say): the 30 days count from live.
    liveChanged: await put('live', { live_at: ago(29 * DAY), updated_at: ago(31 * DAY) }),
    // The mark of where an unpaid page was asked from: gone once the page
    // can no longer be open, whether or not anyone asked what became of it.
    fromOld: await put('checkout', { created_at: ago(46 * MINUTE), updated_at: ago(46 * MINUTE), from_hash: 'a-mark' }),
    fromNew: await put('checkout', { created_at: ago(44 * MINUTE), updated_at: ago(44 * MINUTE), from_hash: 'a-mark' }),
    fromPaid: await put('paid', { created_at: ago(MINUTE), updated_at: ago(MINUTE), from_hash: 'a-mark' }),
    // A place on the list kept before the list stopped keeping phones, a day old.
    waitlistNew: await put('waitlist', { created_at: ago(DAY), updated_at: ago(DAY) }),
  };
  assert.ok((await store.rowById(db, ids.waitlistNew)).phone, 'a place on the list kept before, with its phone');
  await store.purge(db, at);
  const get = async (k) => store.rowById(db, ids[k]);
  for (const k of ['expired31', 'cancelled31', 'waitlist181']) assert.equal(await get(k), null, `${k}: deleted`);
  for (const k of ['expired29', 'cancelled29', 'waitlist179']) assert.ok(await get(k), `${k}: kept`);
  // The phone: 30 days after live, or 30 days after the sign-up last
  // changed, whatever state it rests in; and never on the list.
  const PHONE_GONE = ['live31', 'refused31', 'paidOld', 'reviewOld', 'read61m', 'checkout31', 'paid31', 'review31', 'claiming31', 'claimed31', 'problem31', 'waitlist179', 'waitlistNew',
    'claimingHanded31'];
  const PHONE_KEPT = ['live29', 'refused29', 'expired29', 'cancelled29', 'checkout29', 'paid29', 'review29', 'claiming29', 'claimed29', 'problem29', 'liveChanged', 'claimingHanded29'];
  for (const k of PHONE_GONE) assert.equal((await get(k)).phone, null, `${k}: no phone`);
  for (const k of PHONE_KEPT) assert.ok((await get(k)).phone, `${k}: phone kept`);
  for (const k of ['read61m', 'liveUnread25h', 'live31', 'live29']) assert.equal((await get(k)).link_sealed, null, `${k}: no link`);
  for (const k of ['read59m', 'liveUnread23h', 'paidOld', 'reviewOld', 'refused31', 'problem31', 'claimed31']) assert.equal((await get(k)).link_sealed, 'sealed', `${k}: link kept`);
  // Nothing but the phone goes: the row, its state and the rest are as they were.
  for (const k of ['paidOld', 'reviewOld', 'problem31', 'claimed31', 'claiming31', 'checkout31']) {
    const row = await get(k);
    assert.deepEqual([row.state, row.name, row.email.includes('@'), row.org_name], [k.replace(/Old|\d+/g, ''), 'Avery Chen', true, 'Avery for Council'], `${k}: untouched`);
  }
  assert.deepEqual([(await get('fromOld')).from_hash, (await get('fromNew')).from_hash, (await get('fromPaid')).from_hash], [null, 'a-mark', null]);
  assert.equal(store.STUCK_MS, 45 * MINUTE);

  // From any request, at most once an hour (the clock moved forward, as tests may).
  await say();
  process.env.BASE_CLOCK_SHIFT_MS = String(2 * 60 * MINUTE);
  const first = await put('cancelled', { updated_at: ago(31 * DAY) });
  await ask('GET', '/start/api/config');
  assert.equal(await store.rowById(db, first), null, 'purged by a request');
  const second = await put('cancelled', { updated_at: ago(31 * DAY) });
  await ask('GET', '/start/api/config');
  assert.ok(await store.rowById(db, second), 'not again within the hour');
  process.env.BASE_CLOCK_SHIFT_MS = String(4 * 60 * MINUTE);
  await ask('GET', '/start/api/config');
  assert.equal(await store.rowById(db, second), null, 'an hour on: purged');
  delete process.env.BASE_CLOCK_SHIFT_MS;
});

test('a control centre gone quiet for ten minutes: nothing is taken, and the payment pages still open are closed, five calls a minute at the most', async () => {
  deskUp();
  await unsay();
  await say();
  await db.query(`update start_signups set state = 'expired', from_hash = null where state = 'checkout'`);
  assert.deepEqual([store.QUIET_PASS_MS, store.QUIET_CALLS_MAX], [MINUTE, 5]);
  const open = [];
  for (let i = 0; i < 8; i += 1) {
    const x = await signUp();
    await db.query('update start_signups set created_at = $2 where id = $1', [x.id, new Date(Date.now() - (30 - i) * MINUTE)]);
    open.push(x);
  }
  const states = async () => (await Promise.all(open.map((x) => store.rowById(db, x.id)))).map((r) => r.state);
  const config = async () => (await ask('GET', '/start/api/config')).json;
  // Each pass is this file's to start: as on an instance that has not asked yet.
  const pass = async () => { store._quietForgetForTest(); const c = await config(); await store._quietSettledForTest(); return c; };
  const since = (n) => stand.calls.slice(n).filter((c) => c.path.startsWith('/v1/checkout/sessions/'));
  // Heard from a moment ago, or under ten minutes ago (the list): every page stays open.
  let calls = stand.calls.length;
  assert.equal((await pass()).mode, 'open');
  await say({ ago: 10 * MINUTE - 10_000 });
  assert.equal((await pass()).mode, 'waitlist');
  assert.deepEqual(await states(), Array(8).fill('checkout'));
  assert.deepEqual(since(calls), []);
  // Ten minutes and more. The two oldest were paid a moment ago: closing
  // finds that out, and each is recorded as paid, as it always is.
  stand.pay(open[0].session);
  stand.pay(open[1].session, { risk: 'elevated' });
  await say({ ago: 10 * MINUTE + 5000 });
  calls = stand.calls.length;
  const c = await pass();
  assert.deepEqual([c.open, c.mode], [false, 'closed']);
  assert.deepEqual(await states(), ['paid', 'review', 'cancelled', 'checkout', 'checkout', 'checkout', 'checkout', 'checkout'], 'the oldest first');
  assert.equal(since(calls).length, 5, 'five calls: two pages that would not close asked about, and one closed');
  const paid = await store.rowById(db, open[0].id);
  assert.ok(paid.paid_at instanceof Date && paid.livemode === true && paid.from_hash === null);
  assert.equal((await poll(open[2])).message, 'Payment cancelled. Nothing was charged.');
  assert.equal(await store.slugHeld(db, open[2].slug), false, 'its address is free again');
  // However many requests come in that minute, on this instance or a new
  // one: no second pass, and Stripe is not asked again.
  calls = stand.calls.length;
  const asked = [];
  const query = db.query;
  db.query = (sql, ...more) => { if (/quiet_pass_at/.test(sql)) asked.push(sql); return query.call(db, sql, ...more); };
  store._quietForgetForTest();
  for (let i = 0; i < 40; i += 1) await ask('GET', i % 2 ? '/start/api/config' : `/start/api/check-name?slug=${slugOf()}`);
  db.query = query;
  assert.equal(asked.length, 1, 'one instance asks the database about it once in the minute, whatever the requests');
  for (let i = 0; i < 5; i += 1) await pass();
  await Promise.all(Array.from({ length: 20 }, () => { store._quietForgetForTest(); return config(); }));
  await store._quietSettledForTest();
  assert.deepEqual(since(calls), []);
  assert.deepEqual((await states()).slice(3), Array(5).fill('checkout'));
  // A sign-up sent meanwhile: closed, and nothing is kept.
  const rows = await countRows();
  const r = await ask('POST', '/start/api/signup', { body: form() });
  assert.equal(r.status, 403);
  assert.deepEqual(r.json, { error: W.closed });
  assert.equal(await countRows(), rows);
  // A minute on: the next pass, and no more than its five calls.
  process.env.BASE_CLOCK_SHIFT_MS = String(MINUTE + 1000);
  calls = stand.calls.length;
  await Promise.all(Array.from({ length: 20 }, () => { store._quietForgetForTest(); return config(); }));
  await store._quietSettledForTest();
  assert.equal(since(calls).length, 5);
  assert.deepEqual(await states(), ['paid', 'review', 'cancelled', 'cancelled', 'cancelled', 'cancelled', 'cancelled', 'cancelled']);
  // Stripe not reached: the pages stand, and a later pass tries again.
  delete process.env.BASE_CLOCK_SHIFT_MS;
  await say();
  const stuck = await signUp();
  await say({ mode: 'off', ago: 3 * 60 * MINUTE });
  process.env.BASE_CLOCK_SHIFT_MS = String(3 * MINUTE);
  stand.failExpire = true;
  stand.failRead = true;
  await pass();
  assert.equal((await store.rowById(db, stuck.id)).state, 'checkout');
  stand.failExpire = false;
  stand.failRead = false;
  process.env.BASE_CLOCK_SHIFT_MS = String(5 * MINUTE);
  await pass();
  assert.equal((await store.rowById(db, stuck.id)).state, 'cancelled', 'closed whatever the control centre last said, off included');
  // Heard from again: nothing more is closed.
  delete process.env.BASE_CLOCK_SHIFT_MS;
  await unsay();
  await say();
  const later = await signUp();
  calls = stand.calls.length;
  assert.equal((await pass()).mode, 'open');
  assert.deepEqual(since(calls), []);
  assert.equal((await store.rowById(db, later.id)).state, 'checkout');
  // Never heard from at all: closed, and nothing to close by.
  await unsay();
  await pass();
  assert.equal((await store.rowById(db, later.id)).state, 'checkout');
  // A server that has just started (after being away itself, say) closes
  // nothing in its first minute, whatever it finds: the control centre,
  // which speaks every few seconds, is heard first. A copy of the desk's
  // store loaded now is such a server.
  await say({ ago: 11 * MINUTE });
  await db.query('update start_state set quiet_pass_at = null');
  const started = await import(`../ext/start/store.js?started=${Date.now()}`);
  const loadedAt = Date.now();
  calls = stand.calls.length;
  assert.equal(started.closeWhenQuiet(db, loadedAt + 1000), null, 'a second after it started: no pass');
  assert.equal(started.closeWhenQuiet(db, loadedAt + 59_000 - 1000), null, 'nor at the end of its first minute');
  assert.deepEqual(since(calls), []);
  assert.equal((await store.rowById(db, later.id)).state, 'checkout');
  // Heard from in that minute: nothing is closed after it either.
  await say();
  await started.closeWhenQuiet(db, Date.now() + MINUTE + 1000);
  assert.equal((await store.rowById(db, later.id)).state, 'checkout');
  // Not heard from: a minute after it started, the pass.
  await say({ ago: 11 * MINUTE });
  await db.query('update start_state set quiet_pass_at = null');
  const startedQuiet = await import(`../ext/start/store.js?started=${Date.now()}-quiet`);
  assert.equal(startedQuiet.closeWhenQuiet(db, Date.now() + 1000), null);
  await startedQuiet.closeWhenQuiet(db, Date.now() + MINUTE + 1000);
  assert.equal((await store.rowById(db, later.id)).state, 'cancelled');
  const again = await (async () => { await unsay(); await say(); return signUp(); })();
  // Off (not base.win's own server): nothing runs.
  await say({ ago: 60 * MINUTE });
  await db.query('update start_state set quiet_pass_at = null');
  delete process.env.START_DESK;
  store._quietForgetForTest();
  await store.closeWhenQuiet(db);
  assert.equal((await store.rowById(db, again.id)).state, 'checkout');
  deskUp();
  await db.query(`update start_signups set state = 'expired', from_hash = null where state = 'checkout'`);
  await unsay();
});

test('Turnstile: asked only with both keys; a no is said beside the box', async () => {
  deskUp();
  await say();
  _setTurnstileForTest(`${stand.base}/turnstile`);
  process.env.START_TURNSTILE_SITE_KEY = 'a-site-key-made-up';
  const asked = () => stand.calls.filter((c) => c.path === '/turnstile').length;
  assert.equal((await ask('POST', '/start/api/signup', { body: form({ turnstile_token: 'a-program' }) })).status, 200, 'one key only: not asked');
  assert.equal(asked(), 0);
  process.env.START_TURNSTILE_SECRET = 'a-secret-made-up';
  for (const over of [{ turnstile_token: 'a-program' }, {}, { turnstile_token: 7 }]) {
    const r = await ask('POST', '/start/api/signup', { body: form(over) });
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { ok: false, errors: { turnstile: W.field.turnstile } });
  }
  const r = await ask('POST', '/start/api/signup', { body: form({ turnstile_token: 'a-person' }), ip: '10.88.0.1' });
  assert.equal(r.status, 200);
  const call = stand.calls.findLast((c) => c.path === '/turnstile');
  assert.equal(call.form.get('secret'), 'a-secret-made-up');
  assert.equal(call.form.get('response'), 'a-person');
  assert.equal(call.form.get('remoteip'), '10.88.0.1');
  // Unreachable: no.
  _setTurnstileForTest('http://127.0.0.1:9/turnstile');
  assert.equal((await ask('POST', '/start/api/signup', { body: form({ turnstile_token: 'a-person' }) })).status, 400);
  _setTurnstileForTest(null);
});

test('limits: so many requests from one place, then "too many tries"', async () => {
  deskUp();
  await say();
  const ip = '10.99.0.1';
  for (let i = 0; i < 30; i++) assert.equal((await ask('GET', `/start/api/check-name?slug=${slugOf()}`, { ip })).status, 200);
  const over = await ask('GET', '/start/api/check-name?slug=abc', { ip });
  assert.equal(over.status, 429);
  assert.deepEqual(over.json, { error: W.tooMany });
  assert.equal(over.headers.get('access-control-allow-origin'), 'https://base.win', 'the page can read why');
  assert.equal((await ask('GET', '/start/api/check-name?slug=abc', { ip: '10.99.0.9' })).status, 200, 'another place is not held back');
  const ip3 = '10.99.0.3';
  for (let i = 0; i < 10; i++) assert.equal((await ask('POST', '/start/api/link', { ip: ip3, body: {} })).status, 404);
  assert.equal((await ask('POST', '/start/api/link', { ip: ip3, body: {} })).status, 429);
  // An IPv6 line counts as one place (its /64), whatever the rest of each address says.
  for (let i = 0; i < 30; i++) assert.equal((await ask('GET', `/start/api/check-name?slug=${slugOf()}`, { ip: `2001:db8:99:1:${i.toString(16)}::1` })).status, 200);
  assert.equal((await ask('GET', '/start/api/check-name?slug=abc', { ip: '2001:db8:99:1:ffff:ffff:ffff:ffff' })).status, 429, 'the same line');
  assert.equal((await ask('GET', '/start/api/check-name?slug=abc', { ip: '2001:db8:99:2::1' })).status, 200, 'the line next door');
  // Every limit here is keyed by a visitor's address, so each keeps a table
  // of a fixed size (lib/guard.js dropOldest; hardening.test.js has the rest).
  const made = readFileSync(new URL('../ext/start/routes.js', import.meta.url), 'utf8').match(/makeLimiter\([^)]*\)/g);
  assert.deepEqual(made, ['makeLimiter({ windowMs, max, now, dropOldest: true })']);
});

test('limits count only each address’s own method: anything else is 404 and costs nothing', async () => {
  deskUp();
  await say();
  const ip = '10.99.1.1';
  for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'PATCH']) {
    for (let i = 0; i < 12; i++) {
      const r = await ask(method, '/start/api/signup', { ip, body: ['GET', 'HEAD'].includes(method) ? undefined : form() });
      assert.equal(r.status, 404, method);
      if (method !== 'HEAD') assert.deepEqual(r.json, { error: W.notHere }, method);
    }
  }
  assert.equal((await ask('POST', '/start/api/signup', { ip, body: form() })).status, 200, 'sixty other requests later, a sign-up from there is taken');
  for (let i = 0; i < 40; i++) assert.equal((await ask('POST', '/start/api/check-name?slug=abc', { ip, body: {} })).status, 404);
  assert.equal((await ask('GET', '/start/api/check-name?slug=abc', { ip })).status, 200);
  for (let i = 0; i < 130; i++) assert.equal((await ask('POST', `/start/api/status?id=x&t=y`, { ip, body: {} })).status, 404);
  assert.equal((await ask('GET', '/start/api/status?id=x&t=y', { ip })).status, 404);
  assert.deepEqual((await ask('GET', '/start/api/status?id=x&t=y', { ip })).json, { error: W.notFound }, 'still answered, not held back');
});

test('sign-ups from one place: five in ten minutes and twenty in a day, counting only a form that passed every check', async () => {
  deskUp();
  // No place: each one that counts is a row on the list, with no payment page.
  await say({ capacity: 0 });
  const post = (ip, over) => ask('POST', '/start/api/signup', { ip, body: form(over) });
  // A mistake in the form costs nothing.
  const ip = '10.99.2.1';
  for (let i = 0; i < 8; i++) assert.equal((await post(ip, { agree: false })).status, 400);
  for (let i = 0; i < 4; i++) assert.equal((await post(ip, { email: 'not-an-email' })).status, 400);
  for (let i = 0; i < 5; i++) assert.deepEqual((await post(ip)).json, { ok: true, waitlist: true }, `the ${i + 1}th`);
  const rows = await countRows();
  const sixth = await post(ip);
  assert.equal(sixth.status, 429, 'five sign-ups in ten minutes');
  assert.deepEqual(sixth.json, { error: W.tooMany });
  assert.equal(await countRows(), rows, 'nothing kept');
  assert.equal((await post(ip, { agree: false })).status, 400, 'a mistake still hears what to fix');
  // A try that was turned away is not counted: the wait ends ten minutes
  // after the fifth, however often it was tried in between.
  // (The control centre goes on saying so as the clock moves: a desk that
  // has not heard from it for ten minutes takes nothing at all.)
  const at = async (ms) => { process.env.BASE_CLOCK_SHIFT_MS = String(ms); await say({ capacity: 0 }); };
  for (const minutes of [3, 4, 5, 6, 7, 8, 9]) {
    await at(minutes * MINUTE);
    assert.equal((await post(ip)).status, 429, `${minutes} minutes on`);
  }
  await at(10 * MINUTE + 1000);
  assert.deepEqual((await post(ip)).json, { ok: true, waitlist: true }, 'ten minutes after the fifth');
  // Anything posted at all: thirty in ten minutes, before it is read.
  const ip2 = '10.99.2.2';
  await at(0);
  for (let i = 0; i < 30; i++) assert.equal((await post(ip2, { agree: false })).status, 400);
  const junk = await ask('POST', '/start/api/signup', { ip: ip2, raw: '{' });
  assert.equal(junk.status, 429, 'the thirty-first, whatever it holds');
  assert.equal((await post(ip2)).status, 429);
  // Twenty in a day.
  const ip3 = '10.99.2.3';
  for (let round = 0; round < 4; round++) {
    await at(round * 11 * MINUTE);
    for (let i = 0; i < 5; i++) assert.equal((await post(ip3)).status, 200, `round ${round + 1}`);
  }
  await at(44 * MINUTE);
  assert.equal((await post(ip3)).status, 429, 'the twenty-first in a day');
  await at(23 * 60 * MINUTE);
  assert.equal((await post(ip3)).status, 429, 'still the same day');
  await at(24 * 60 * MINUTE + 34 * MINUTE);
  assert.equal((await post(ip3)).status, 200, 'a day after the first');
  delete process.env.BASE_CLOCK_SHIFT_MS;
});

test('the addresses no one may choose: the first worker’s, the control centre’s and its DNS client’s lists, all here', async () => {
  const worker = readFileSync(new URL('../../apps/signup-worker/src/config.js', import.meta.url), 'utf8');
  const workerNames = [.../export const RESERVED = new Set\(\[([\s\S]*?)\]\);/.exec(worker)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const centre = readFileSync(new URL('../../apps/platform/campaigns.mjs', import.meta.url), 'utf8');
  const centreNames = [.../export const RESERVED = \[([^\]]*)\]/.exec(centre)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(workerNames.length > 50, 'the worker’s list read');
  // Read in full: the control centre's 22 names, and any it adds later (the
  // ready servers' change adds signup, pool, start and ready). Each one it
  // has is checked below, so a name added there and not here still fails.
  assert.ok(centreNames.length >= 22, 'the control centre’s list read');
  for (const name of ['ops', '_ops', '_hooks', 'sample', 'staging', 'demo', 'hq']) assert.ok(centreNames.includes(name), `the control centre’s list read: ${name}`);
  // The names the control centre's DNS client keeps for base.win itself, as
  // it exports them: an address it would never make is never sold.
  const { DNS_RESERVED } = await import('../../apps/platform/dns-api.mjs');
  assert.ok(DNS_RESERVED instanceof Set && DNS_RESERVED.size >= 39, 'the DNS client’s list read');
  for (const name of ['webmail', 'autodiscover', 'autoconfig', 'send', 'bounce', 'bounces', 'ns1', 'ns2', 'imap', 'pop', 'pop3', 'ftp', 'shop', 'store', 'try', 'mx', 'ns']) {
    assert.ok(DNS_RESERVED.has(name), `the DNS client’s list read: ${name}`);
  }
  for (const name of DNS_RESERVED) {
    assert.ok(rules.RESERVED.has(name), `the DNS client keeps ${name}`);
    if (rules.SLUG_RE.test(name) && name.length >= 3) assert.equal(rules.slugProblem(name), W.reserved, name);
  }
  // Names that read as a part of base.win's own service.
  const service = ['payment', 'checkout', 'auth', 'sso', 'password', 'reset', 'invoice', 'refund', 'portal', 'dashboard', 'console', 'mta-sts',
    'www1', 'wwww', 'ops1', 'ops-team', 'hq-ops', 'opsbase', 'sign-up', 'openpgpkey', 'wpad', 'postmaster', 'abuse', 'noreply', 'webhooks'];
  assert.deepEqual([...rules.SERVICE_RESERVED].sort(), [...service].sort());
  for (const name of service) assert.equal(rules.slugProblem(name), W.reserved, name);
  const all = new Set([...workerNames, ...centreNames, ...DNS_RESERVED, ...service, 'signup', 'pool', 'start', 'ready']);
  for (const name of all) assert.ok(rules.RESERVED.has(name), name);
  assert.equal(rules.RESERVED.size, all.size, 'and no other');
  // Nor an address whose first or last word names one of base.win's own
  // servers or pages, with or without a number after it.
  for (const name of ['ops-surrey', 'surrey-ops', 'team-hq', 'hq-team', 'www-jane', 'jane-www', 'www2', 'mail2', 'auth-jane', 'jane-auth', 'pay-jane', 'jane-pay',
    'billing-desk', 'jane-billing', 'ops2-team', 'team-hq12', 'admin1', 'support2',
    'admin-team', 'school-admin', 'password-help', 'jane-payments', 'payment-desk', 'login-surrey', 'jane-signin', 'signup-here', 'webmail-surrey', 'smtp-relay']) {
    assert.equal(rules.slugProblem(name), W.reserved, name);
  }
  // Nor one that reads as any of them once its numbers are read as the
  // letters they stand for.
  for (const name of ['0ps', '0ps-team', 'team-0ps', 'adm1n', '4dmin', 'he1p', 'b1lling', 'st4tus', 'd0cs', 'supp0rt', 'l0gin', 'ba5e', 'b4se-win', 'p4y-jane', 'jane-4uth']) {
    assert.equal(rules.slugProblem(name), W.reserved, name);
  }
  for (const name of ['ward5', 'district-7', 'smith4mayor', 'top5-ideas', 'area-51-club', 'route-66-riders', 'administration-watch', 'accountability-now', 'paymaster-union']) {
    assert.equal(rules.slugProblem(name), null, name);
  }
  // Ordinary names that hold those letters are still free to choose.
  for (const name of ['workshops', 'bishops-for-council', 'payne-for-council', 'authors-guild', 'paid-leave-now', 'equal-pay-day-rally', 'hqfoo', 'jane-doe-for-council',
    'vote2026', 'team2026', 'ward-10-team', 'shopkeepers', 'storefront-surrey', 'trying-times', 'mailers-union', 'sender-friends']) {
    assert.equal(rules.slugProblem(name), null, name);
  }
});

test('held for the owner: names that read as a bank, a government office or a sign-in page; ordinary campaign names pass', () => {
  // Held: a person looks before the server is set up. The words are the owner's.
  for (const [name, hits] of [
    ['scotiabank', ['bank']], ['tdbank', ['bank']], ['bankofcanada', ['bank']], ['bank-of-canada', ['bank']], ['first-community-bank', ['bank']],
    ['royal-bank', ['bank']], ['tdbanks', ['bank']], ['governor-bank', ['bank']],
    ['electionbc', ['election + bc']], ['election-canada', ['election + canada']], ['votebc', ['vote + bc']], ['bc-votes', ['votes + bc']],
    ['Elections British Columbia', ['elections']], ['Election British Columbia', ['election + britishcolumbia']],
    ['e1ections-bc', ['elections']], ['elections-bc', ['elections']],
    ['servicecanada', ['service + canada']], ['service-ontario', ['service + ontario']], ['canada-revenue', ['canadarevenue']], ['Revenu Québec', ['revenuquebec']],
    ['cityofsurrey', ['city of']], ['city-of-surrey', ['city of']], ['Town of Smithers', ['town of']],
    ['interac-etransfer', ['interac']], ['interactransfer', ['interac']], ['cra-refund', ['cra']], ['amazon-prime', ['amazon']], ['amazonaccount', ['amazon']],
    ['appleid', ['apple']],
    ['securerbc', ['secure', 'rbc']], ['secure-pay', ['secure']], ['stripepayments', ['stripe']],
    ['paypa1', ['paypal']], ['g00gle', ['google']], ['micros0ft', ['microsoft']], ['supp0rt-desk', ['support']], ['s1gnin-here', ['signin']],
    ['govbc', ['gov']], ['gov-bc', ['gov']], ['bcgov', ['gov']], ['my-cibc', ['cibc']], ['bmo', ['bmo']], ['RBC Rewards', ['rbc']],
    ['riverbanklogin', ['login']], ['fairbanksecure', ['secure']], ['support-jane', ['support']],
    // A letter of another alphabet that looks like a Latin one, or a mark
    // nobody sees, reads as the word it was made to look like.
    ['Gоvernment of Canada', ['government']], ['Gov​ernment', ['government']], ['Аррӏе ID', ['apple']],
    // The same offices in French, an account to verify, and base.win's own
    // name at the end of a longer word.
    ['Gouvernement du Québec', ['gouvernement']], ['gouv-qc', ['gouv']], ['Banque Nationale', ['banque']], ['Services Canada', ['services + canada']],
    ['account-verification', ['account', 'verification']], ['Verified Accounts', ['verified', 'accounts']], ['my-account', ['account']],
    ['thebase-win', ['base-win']], ['the-basewin-team', ['base-win']],
  ]) {
    assert.deepEqual(rules.reviewHits(name), hits, name);
  }
  assert.equal(rules.mixedAlphabets('Gоvernment of Canada'), true);
  assert.match(rules.reviewWhy({ risk: 'normal', livemode: true, slug: 'abc', org_name: 'Pаrks Board' }), /^the name has: two alphabets in one word$/);
  // Not held, and not refused: ordinary names of campaigns, nonprofits and
  // fundraisers that hold one of those words. A food bank is one of the
  // organizations base.win is for, and nobody takes it for a bank.
  for (const name of ['friends-of-the-food-bank', 'The Food Bank Drive', 'foodbankdrive', 'blood-bank-volunteers', 'riverbank-neighbours', 'riverbankneighbours',
    'fairbanks-first', 'banks-for-mayor', 'west-bank-solidarity', 'embankment-trust',
    'smith-for-governor', 'smithforgovernor', 'Governance Matters', 'friends-of-govan', 'mcgovern-for-mayor', 'Nongovernmental Alliance',
    'supporters-of-jane', 'janesupporters', 'secured-futures', 'housing-insecure', 'stars-and-stripes', 'applegate-for-council', 'applegateforcouncil',
    'pineapple-express', 'apple-valley-residents', 'grapple-club', 'interactive-arts', 'youth-interact', 'amazonia-watch', 'amazonians-united',
    'Surrey Party for the Election', 'vote-jane-2026', 'vote-on-friday', 'election-day-volunteers', 'devote', 'bc-service-workers',
    'community-service-society', 'city-office-workers', 'state-of-the-art', 'surrey-first', 'jane-doe-for-council', 'accra-friends', 'democracy-now',
    'timber-crafts', 'petition-signing', 'designing-futures', 'logistics-club', 'ward-10-team', 'team2026', 't12345678-12', 'o13570084-3',
    'Café Québécois', 'Punjabi ਪੰਜਾਬੀ Society', '中華會館 Chinese Benevolent Association',
    'accountability-now', 'Bonne gouvernance Laval', 'Banque alimentaire de Laval', 'banques-alimentaires-quebec', 'services-for-seniors',
    'home-base-winnipeg', 'Home Base Winter Shelter', 'verity-house']) {
    assert.deepEqual(rules.reviewHits(name), [], name);
    assert.equal(rules.mixedAlphabets(name), false, name);
    assert.equal(rules.reviewWhy({ risk: 'normal', livemode: true, slug: 'abc', org_name: name }), null, name);
  }
  for (const address of ['friends-of-the-food-bank', 'smith-for-governor', 'supporters-of-jane', 'vote-jane-2026']) assert.equal(rules.slugProblem(address), null, `${address}: free to choose`);
});

test('the email is asked for twice, and a name is a name: never a web address or an email address', async () => {
  deskUp();
  await say();
  const post = (over) => ask('POST', '/start/api/signup', { body: { ...form(), ...over } });
  // The two must match, whatever the capitals or the spaces around them.
  const two = await post({ email: `jane+${RUN}@example.org`, email2: `jame+${RUN}@example.org` });
  assert.equal(two.status, 400);
  assert.deepEqual(two.json, { ok: false, errors: { email2: W.field.email2 } });
  assert.equal(W.field.email2, "The two email addresses don't match.");
  assert.deepEqual((await post({ email: `jane+${RUN}@example.org`, email2: '' })).json, { ok: false, errors: { email2: W.field.email2 } });
  assert.deepEqual((await post({ email: `jane+${RUN}@example.org`, email2: 7 })).json, { ok: false, errors: { email2: W.field.email2 } });
  assert.equal((await post({ email: `Jane+${RUN}-a@Example.org`, email2: ` jane+${RUN}-a@example.ORG ` })).status, 200, 'the same address');
  // A page loaded before the second box was there sends one: taken as before.
  assert.equal((await post({ email: `jane+${RUN}-b@example.org` })).status, 200);
  // A bad address is said once, beside the first box.
  assert.deepEqual((await post({ email: 'not-an-email', email2: 'not-an-email' })).json, { ok: false, errors: { email: W.field.email } });
  // The person's name and the organization's go into the emails base.win sends.
  assert.equal(W.field.noAddress, 'Enter a name here, not a web address or an email address.');
  for (const bad of ['https://example.org/verify', 'Avery http://example.org', 'www.example.org', 'Visit WWW.example.org today', 'avery@example.org', 'Avery @ home', 'ftp://x']) {
    assert.deepEqual((await post({ name: bad })).json, { ok: false, errors: { name: W.field.noAddress } }, `name: ${bad}`);
    assert.deepEqual((await post({ org_name: bad })).json, { ok: false, errors: { org_name: W.field.noAddress } }, `organization: ${bad}`);
  }
  for (const fine of ['Avery Chen-O’Neil', 'Dr. A. Chen, Jr.', 'Awww Shucks Bakers', 'Friends of Ward 3: Surrey', 'Jane & Co. / Surrey First']) {
    assert.equal((await post({ name: fine, org_name: fine })).status, 200, fine);
  }
});

test('a payment page Stripe has no record of: expired once no page could still be open, and never for any other answer', async () => {
  deskUp();
  await say();
  assert.equal(store.STUCK_MS, 45 * MINUTE);
  const made = (s, ms) => db.query('update start_signups set created_at = $2, stripe_checked_at = null where id = $1', [s.id, new Date(Date.now() - ms)]);
  // Stripe answers 404 for this one.
  const gone = await signUp();
  stand.sessions.delete(gone.session);
  await made(gone, 44 * MINUTE);
  assert.equal((await poll(gone)).state, 'checkout', '44 minutes after it was made: it could still be open');
  assert.equal(await store.slugHeld(db, gone.slug), true);
  // Stripe down, or not answering as itself: the address is never let go.
  const down = await signUp();
  await made(down, 3 * 60 * MINUTE);
  stand.failRead = true;
  assert.equal((await poll(down)).state, 'checkout', 'an error of Stripe’s own');
  stand.failRead = false;
  process.env.STRIPE_API_BASE = 'http://127.0.0.1:9';
  await stale(down);
  assert.equal((await poll(down)).state, 'checkout', 'not reached');
  process.env.STRIPE_API_BASE = stand.base;
  assert.equal(await store.slugHeld(db, down.slug), true);
  await made(gone, 45 * MINUTE + 1000);
  const st = await poll(gone);
  assert.deepEqual([st.state, st.step, st.message], ['expired', 0, W.expired]);
  assert.equal(await store.slugHeld(db, gone.slug), false, 'the address is free again');
  assert.ok((await signUp({ slug: gone.slug })).checkout_url, 'and can be had');
  // Paid in the end, the other one is honoured however long it took.
  stand.pay(down.session);
  await stale(down);
  assert.equal((await poll(down)).state, 'paid');
});

test('a sign-up that has been paid is never closed or expired after the fact: every such change is made only to a row still waiting for payment', async () => {
  deskUp();
  await say();
  // Each case: a copy of the row read while its page was open, the row paid
  // meanwhile (another request saw the payment first), and then Stripe made
  // to say the page is closed, expired or gone. The row stays paid.
  const paidMeanwhile = async (over = {}) => {
    const s = await signUp();
    const copy = await store.rowById(db, s.id);
    await db.query(`update start_signups set state = 'paid', paid_at = $2, created_at = coalesce($3, created_at) where id = $1`, [s.id, new Date(), over.made ?? null]);
    return { ...s, copy: { ...copy, ...(over.made ? { created_at: over.made } : {}), ...(over.copy || {}) } };
  };
  const still = async (s, label) => {
    const row = await store.rowById(db, s.id);
    assert.deepEqual([row.state, row.paid_at instanceof Date], ['paid', true], label);
    assert.equal(await store.slugHeld(db, s.slug), true, `${label}: its address stays its own`);
  };
  // Closing (the applicant's own cancel, a new try from the same browser,
  // the desk no longer selling): Stripe says the page is closed.
  const a = await paidMeanwhile();
  assert.equal((await store.closeCheckout(db, a.copy)).state, 'paid', 'closing answers with the row as it is');
  assert.equal(stand.sessions.get(a.session).status, 'expired', 'Stripe did say closed');
  await still(a, 'closed at Stripe');
  // Asking what became of it: Stripe says expired.
  const b = await paidMeanwhile();
  stand.expire(b.session);
  assert.equal((await store.refresh(db, b.copy)).state, 'paid');
  await still(b, 'expired at Stripe');
  // Stripe has no record of it, long after it was made.
  const c = await paidMeanwhile({ made: new Date(Date.now() - store.STUCK_MS - MINUTE) });
  stand.sessions.delete(c.session);
  assert.equal((await store.refresh(db, c.copy)).state, 'paid');
  await still(c, 'gone at Stripe');
  // A copy from before its page was opened, over a minute old.
  const d = await paidMeanwhile({ made: new Date(Date.now() - 2 * MINUTE), copy: { stripe_session: null } });
  assert.equal((await store.refresh(db, d.copy)).state, 'paid');
  assert.equal((await store.closeCheckout(db, d.copy)).state, 'paid');
  await still(d, 'never opened, by the copy');
  // And paid twice over is paid once: a second look changes nothing.
  const e = await paidMeanwhile();
  const before = await store.rowById(db, e.id);
  stand.pay(e.session);
  assert.equal((await store.refresh(db, e.copy)).state, 'paid');
  assert.deepEqual(await store.rowById(db, e.id), before);
});

test('paid and waiting: after a few minutes the page says it can take a while, in words that are true', async () => {
  deskUp();
  await say();
  const s = await signUp();
  stand.pay(s.session);
  await stale(s);
  let st = await poll(s);
  assert.deepEqual([st.state, st.message], ['paid', null], 'just paid: the steps speak for themselves');
  const paid = (ms) => db.query('update start_signups set paid_at = $2 where id = $1', [s.id, new Date(Date.now() - ms)]);
  await paid(2 * MINUTE);
  assert.equal((await poll(s)).message, null);
  await paid(3 * MINUTE + 1000);
  st = await poll(s);
  // This server can't send email (nothing is set for it): the page never says it will.
  assert.equal(st.message, 'We have your payment. Your workspace is being made; this can take a while. Your link will show on this page when it is ready.');
  assert.equal(st.message, W.paidWaitingNoEmail);
  assert.equal(st.email, null);
  assert.equal(W.paidWaiting, "We have your payment. Your workspace is being made; this can take a while. We'll email you when it's ready.");
  for (const words of [W.paidWaiting, W.paidWaitingNoEmail]) assert.doesNotMatch(words, /minute|second|moment|soon|shortly|hour/i, 'no time promised');
  // Handed to a server, and still waiting: the same.
  await db.query(`update start_signups set state = 'claiming' where id = $1`, [s.id]);
  assert.equal((await poll(s)).message, W.paidWaitingNoEmail);
  // Set up: the page has the link, and says nothing about waiting.
  await db.query(`update start_signups set state = 'claimed', claimed_at = now() where id = $1`, [s.id]);
  assert.equal((await poll(s)).message, null);
  // Held for the owner: its own words, as before.
  await db.query(`update start_signups set state = 'review' where id = $1`, [s.id]);
  assert.equal((await poll(s)).message, W.review);
});

test('the words: plain, and never the payment processor’s name or another outside service’s', () => {
  const said = [];
  const walk = (v) => (typeof v === 'string' ? said.push(v) : Object.values(v).forEach(walk));
  walk(W);
  walk(KIND_WORDS);
  said.push(...steps('avery'));
  assert.ok(said.length > 40);
  for (const words of said) {
    assert.doesNotMatch(words, /stripe|turnstile|cloudflare|recaptcha|render|resend|sendgrid|mailchimp|google|gmail|paypal|apple|microsoft|postgres|amazon|\baws\b|github|twilio/i, words);
    // And none of the names base.win's own pages never say (scripts/front-partner-names.mjs).
    assert.deepEqual(partnersIn(words), [], words);
  }
  // The words the plan fixed, as fixed.
  assert.equal(W.closed, 'Sign-ups open soon.');
  assert.equal(W.check, 'Please try the check again.');
  assert.equal(W.tooMany, 'Too many tries. Please wait a few minutes.');
  assert.equal(W.tryAgain, "We couldn't check that address just now. Try again in a minute.");
  assert.equal(W.payDown, "We couldn't open the payment page. Nothing was charged. Please try again.");
  assert.equal(W.noLink, "Your link isn't ready yet.");
  // The list and a problem: no email is promised that only a person can
  // send (nothing emails the list, and no page shows a person who is on
  // it), and each says what the applicant can do. The list has one name
  // wherever an applicant reads it.
  assert.equal(W.waitlist, "You're on the waiting list. Nothing was charged. We don't email the list automatically: check base.win/start any time, or write to go@base.win to ask when there's room.");
  for (const words of [W.waitlist, W.waitlistFull, W.listFull]) {
    assert.match(words, /\bwaiting list\b/, words);
    assert.doesNotMatch(words, /waitlist|to tell you|only to/i, words);
  }
  assert.equal(W.problem, "Setting up is taking longer than it should. We've been told. If you haven't heard from us, write to go@base.win.");
  for (const words of [W.waitlist, W.waitlistFull, W.problem]) {
    assert.doesNotMatch(words, /we(?:'|’)ll (?:email|write|tell)|will email/i, words);
    assert.match(words, /go@base\.win/, words);
  }
  assert.deepEqual(steps('avery'), ['Payment received', 'Your own server', 'Your workspace is set up', 'avery.base.win connected']);
});

test('delete-person guard: the desk’s tables are there and registered (an applicant is never a person on file)', async () => {
  const tables = (await db.query(
    `select table_name from information_schema.tables where table_schema = current_schema() and table_name in ('start_signups', 'start_state') order by 1`,
  )).rows.map((r) => r.table_name);
  assert.deepEqual(tables, ['start_signups', 'start_state']);
  assert.equal(TABLES.start_signups.rule, 'none');
  assert.deepEqual(await unregistered(db), []);
});

test('no answer gives away a token, a hash, the key or the sealed link', async () => {
  const rows = (await db.query('select status_hash, claim_hash, link_sealed from start_signups')).rows;
  const secrets = new Set([LIVE_KEY, TEST_KEY, SEAL_KEY, NEW_SEAL_KEY, PREVIEW_CODE, store.sha256hex(PREVIEW_CODE), ...handedOut.keys(),
    ...rows.flatMap((r) => [r.status_hash, r.claim_hash, r.link_sealed]).filter((v) => v && v !== 'sealed')]);
  assert.ok(handedOut.size > 20 && answers.length > 100, 'checked across this file’s answers');
  for (const [i, a] of answers.entries()) {
    for (const secret of secrets) {
      if (!a.text.includes(secret)) continue;
      assert.equal(handedOut.get(secret), i, `${a.what} gave away a secret`);
    }
  }
  // t and k: in the sign-up's own answer only, once.
  for (const [secret, i] of handedOut) assert.match(answers[i].what, /^POST \/start\/api\/signup$/, secret.slice(0, 4));
});
