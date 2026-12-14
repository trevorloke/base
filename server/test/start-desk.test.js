// The sign-up desk behind base.win/start (ext/start): off everywhere but
// base.win's own server and never on the demo; who may call it (base.win's
// own pages, exactly, with no cookies); what the form is offered in every
// state the control centre can say; the check of the form; the waitlist;
// whether an address is free (sign-ups, the control centre's names, DNS);
// the payment page exactly as Stripe is asked for it; the progress, what
// Stripe says became of a payment, and closing an unpaid page; the first
// sign-in link, sealed and handed only to the browser that paid; the purge;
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
});
after(() => {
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
// What the control centre says (a later change writes this row; here, the test).
const say = ({ mode = 'open', capacity = 1000, breaker = false, code = null, taken = [], ago = 0 } = {}) => db.query(
  `insert into start_state (id, mode, capacity, breaker, preview_hash, taken, said_at) values (1, $1, $2, $3, $4, $5, $6)
   on conflict (id) do update set mode = $1, capacity = $2, breaker = $3, preview_hash = $4, taken = $5, said_at = $6`,
  [mode, capacity, breaker, code ? store.sha256hex(code) : null, JSON.stringify(taken), new Date(Date.now() - ago)],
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
  assert.deepEqual(Object.keys(kept1).sort(), ['city', 'country', 'election_date', 'email', 'first_use', 'jurisdiction', 'kind', 'name', 'office',
    'org_name', 'phone', 'region', 'slug', 'terms_version', 'tz'], 'nothing else the form sent');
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
  // The same again: still one row.
  await ask('POST', '/start/api/signup', { body: f });
  assert.equal((await db.query('select count(*)::int as n from start_signups where email = $1', [f.email])).rows[0].n, 1);
  // Open again: the address is anyone's.
  await say();
  const other = await signUp({ slug: f.slug });
  assert.ok(other.checkout_url);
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
  const f = form({ email: `Avery.Chen+${RUN}@Example.ORG`, slug: `T${RUN}-Pay`, region: 'B.C.', first_use: ['website', 'donations', 'people', 'email'] });
  const slug = `t${RUN}-pay`;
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

test('holds: two unpaid payment pages per email; the same address again replaces its own', async () => {
  deskUp();
  await say();
  const email = `holds+${RUN}@example.org`;
  const a = await signUp({ email });
  const bForm = form({ email });
  const b = await signUp({ email: bForm.email, slug: bForm.slug });
  const third = await ask('POST', '/start/api/signup', { body: form({ email }) });
  assert.equal(third.status, 400);
  assert.deepEqual(third.json, { ok: false, errors: { email: W.field.holds } });
  assert.equal((await ask('POST', '/start/api/signup', { body: form({ email: email.toUpperCase() }) })).status, 400, 'the same email in capitals');
  // Another email, the same address: taken.
  assert.deepEqual((await ask('POST', '/start/api/signup', { body: form({ slug: b.slug }) })).json, { ok: false, errors: { slug: W.taken } });
  // The same email and address: its own page is closed at Stripe first, then replaced.
  const again = await ask('POST', '/start/api/signup', { body: bForm });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.notEqual(again.json.id, b.id);
  assert.equal(sessionCalls('POST', `/v1/checkout/sessions/${b.session}/expire`), 1, 'closed at Stripe');
  assert.equal((await store.rowById(db, b.id)).state, 'cancelled');
  assert.equal((await store.rowById(db, again.json.id)).state, 'checkout');
  assert.equal((await store.rowById(db, a.id)).state, 'checkout', 'the other address is untouched');
  const old = await poll(b);
  assert.equal(old.state, 'cancelled');
  assert.equal(old.message, W.cancelled);
  // If Stripe can't close it, no second page is opened.
  stand.failExpire = true;
  const pages = stand.sessions.size;
  const stuck = await ask('POST', '/start/api/signup', { body: bForm });
  stand.failExpire = false;
  assert.equal(stuck.status, 502);
  assert.deepEqual(stuck.json, { error: W.payDown });
  assert.equal(stand.sessions.size, pages);
  assert.equal((await store.rowById(db, again.json.id)).state, 'checkout', 'the open page stands');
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
    step: 0, link_ready: false, message: null,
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
    ['the name has: paypal, login', { slug: `pay-pal-log-in-${RUN}` }, {}],
    ['the name has: paypal, support', { slug: `paypalsupport${RUN}` }, {}],
    ['the name has: apple, support', { org_name: 'AppleSupport Desk' }, {}],
    // An election office's or a government's name run together with a place.
    ['the name has: elections', { slug: `electionsbc${RUN}` }, {}],
    ['the name has: gov', { slug: `bcgov${RUN}` }, {}],
    ['card risk: elevated; a test payment; the name has: bank', { org_name: 'The Food Bank Drive' }, { risk: 'elevated', livemode: false }],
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
  assert.deepEqual(r.json, { ok: true, url: `${temp}/reset#t=${token}`, temporary: true });
  const firstRead = (await store.rowById(db, s.id)).link_read_at;
  assert.ok(firstRead instanceof Date);
  // Live: its own address.
  await db.query(`update start_signups set state = 'live', live_at = $2 where id = $1`, [s.id, new Date()]);
  r = await ask('POST', '/start/api/link', { body: both });
  assert.deepEqual(r.json, { ok: true, url: `https://${s.slug}.base.win/reset#t=${token}`, temporary: false });
  assert.equal((await store.rowById(db, s.id)).link_read_at.getTime(), firstRead.getTime(), 'read the first time only');
  st = await poll(s);
  assert.deepEqual([st.state, st.step, st.link_ready], ['live', 4, true]);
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
  };
  await store.purge(db, at);
  const get = async (k) => store.rowById(db, ids[k]);
  for (const k of ['expired31', 'cancelled31', 'waitlist181']) assert.equal(await get(k), null, `${k}: deleted`);
  for (const k of ['expired29', 'cancelled29', 'waitlist179']) assert.ok(await get(k), `${k}: kept`);
  for (const k of ['live31', 'refused31']) assert.equal((await get(k)).phone, null, `${k}: no phone`);
  for (const k of ['live29', 'refused29', 'expired29', 'cancelled29', 'paidOld', 'reviewOld', 'read61m']) assert.ok((await get(k)).phone, `${k}: phone kept`);
  for (const k of ['read61m', 'liveUnread25h', 'live31', 'live29']) assert.equal((await get(k)).link_sealed, null, `${k}: no link`);
  for (const k of ['read59m', 'liveUnread23h', 'paidOld', 'reviewOld', 'refused31']) assert.equal((await get(k)).link_sealed, 'sealed', `${k}: link kept`);
  for (const k of ['paidOld', 'reviewOld']) assert.equal((await get(k)).state, (k === 'paidOld' ? 'paid' : 'review'), `${k}: untouched`);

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
  const ip2 = '10.99.0.2';
  for (let i = 0; i < 5; i++) assert.equal((await ask('POST', '/start/api/signup', { ip: ip2, body: form({ agree: false }) })).status, 400);
  assert.equal((await ask('POST', '/start/api/signup', { ip: ip2, body: form() })).status, 429, 'five sign-ups in ten minutes');
  const ip3 = '10.99.0.3';
  for (let i = 0; i < 10; i++) assert.equal((await ask('POST', '/start/api/link', { ip: ip3, body: {} })).status, 404);
  assert.equal((await ask('POST', '/start/api/link', { ip: ip3, body: {} })).status, 429);
});

test('the addresses no one may choose: the first worker’s and the control centre’s lists, all here', () => {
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
  const all = new Set([...workerNames, ...centreNames, 'signup', 'pool', 'start', 'ready']);
  for (const name of all) assert.ok(rules.RESERVED.has(name), name);
  assert.equal(rules.RESERVED.size, all.size, 'and no other');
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
