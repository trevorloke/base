// The control centre's own calls to the sign-up desk (ext/start ops.js), and
// the desk's emails (mail.js): who may call (only a bw-ops.v1 token signed
// for this server, this call and this body, once; off, 404; never a CORS
// header); what the control centre says, as the form then sees it; approve
// and refuse; the paid sweep, which sees a payment made after the tab was
// closed; the paid rows as a ready server is set up from them, and
// claiming; the reports (set up, live, stopped) as the progress page and
// /link then show them; where the sign-ups it asks about stand; the payment
// pages closed once the desk stops selling; a sign-up stopped as a problem
// ended like one refused; the applicant's email, once for each link; the
// owner's notices, of a sign-up and of the list,
// with nothing of the applicant's own; and that no answer or log line gives
// away a link, the sealed link or an applicant's email or phone. Stripe, DNS
// and the email sender are stand-ins: nothing here reaches the internet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { format } from 'node:util';
import { bothNames } from '../../shared/old-names.js';
import { partnersIn } from '../../scripts/front-partner-names.mjs';
import { signRequest } from './platform-token-sign.js';
import { startFakeMail } from './fake-mail.js';

const { freshDb, runTag } = await import('./helpers.js');
const { app } = await import('../index.js');
const { W, readyEmail } = await import('../ext/start/words.js');
const { TERMS_VERSION } = await import('../ext/start/rules.js');
const store = await import('../ext/start/store.js');
const { _setDnsForTest } = await import('../ext/start/outside.js');
const { _mailSettledForTest, linkMark, tellOwnerOfList } = await import('../ext/start/mail.js');
const { OPS_BODY_MAX, CLOSE_AT_ONCE, WANT_MAX, _closingSettledForTest } = await import('../ext/start/ops.js');
const { bootstrapV2Input } = await import('../routes/bootstrap.js');
const { twoStepByDefault } = await import('../lib/setup.js');

const SETTINGS = ['START_DESK', 'START_STRIPE_KEY', 'START_TURNSTILE_SITE_KEY', 'START_TURNSTILE_SECRET', 'STRIPE_API_BASE', 'START_NOTIFY_TO',
  'BASE_FORM_ORIGINS', 'BASE_PLATFORM_PUBKEY', 'RENDER_EXTERNAL_URL', 'DEMO_SANDBOXES',
  'MAIL_PROVIDER', 'MAIL_FROM', 'RESEND_API_KEY', 'RESEND_API_BASE', 'SENDGRID_API_KEY',
  ...['BASE_OWN_URL', 'BASE_TWO_STEP_KEY', 'BASE_ENV', 'BASE_DEMO_EMAIL', 'BASE_CLOCK_SHIFT_MS', 'BASE_TRUSTED_PROXIES'].flatMap(bothNames)];
const kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));

// The control centre's test key and its example call (platform-token-vector.json).
const PV = JSON.parse(readFileSync(new URL('./platform-token-vector.json', import.meta.url), 'utf8'));
const OPS_CASE = PV.cases.find((c) => c.name === 'ops');
// This server's own address, as the example call names it; and a ready server's.
const HQ = OPS_CASE.aud;
const BOOT_AUD = PV.cases.find((c) => c.name === 'boot').aud;

const LIVE_KEY = 'rk_live_made_up_for_the_ops_test';
const TEST_KEY = 'rk_test_made_up_for_the_ops_test';
const SEAL_KEY = 'a-sealing-key-made-up-for-the-ops-test-0123456789';
const PREVIEW_CODE = 'a-preview-code-made-up-for-the-ops-test';
const TEMP = 'https://pool-a1b2c3.example.test';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// ── Stripe, stood in ──
const stand = {
  base: '', calls: [], sessions: new Map(), n: 0, failRead: false,
  open() {
    this.n += 1;
    const id = `cs_test_${runTag}_${this.n}`;
    const s = { id, status: 'open', payment_status: 'unpaid', livemode: false, payment_intent: null, url: `https://pay.example.test/${id}` };
    this.sessions.set(id, s);
    return s;
  },
  pay(id, { risk = 'normal', livemode = true } = {}) {
    Object.assign(this.sessions.get(id), {
      status: 'complete', payment_status: 'paid', livemode,
      payment_intent: {
        id: `pi_${id}`, object: 'payment_intent',
        latest_charge: { id: `ch_${id}`, object: 'charge', created: Math.floor(Date.now() / 1000), outcome: { risk_level: risk } },
      },
    });
  },
  expire(id) { this.sessions.get(id).status = 'expired'; },
};
const view = (s) => ({ id: s.id, object: 'checkout.session', status: s.status, payment_status: s.payment_status, livemode: s.livemode, url: s.url, payment_intent: s.payment_intent });
const server = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const url = new URL(req.url, 'http://stand.test');
    stand.calls.push({ method: req.method, path: url.pathname });
    const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') return send(200, view(stand.open()));
    const m = /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(url.pathname);
    const s = m && stand.sessions.get(decodeURIComponent(m[1]));
    if (!s) return send(404, { error: { message: 'No such checkout session' } });
    if (req.method === 'GET' && !m[2]) return stand.failRead ? send(500, { error: { message: 'down' } }) : send(200, view(s));
    if (req.method === 'POST' && m[2]) {
      if (s.status !== 'open') return send(400, { error: { message: 'Only an open Checkout Session can be expired.' } });
      s.status = 'expired';
      return send(200, view(s));
    }
    return send(404, { error: { message: 'no such route' } });
  });
});
// How often Stripe was asked about one payment page.
const reads = (session) => stand.calls.filter((c) => c.method === 'GET' && c.path === `/v1/checkout/sessions/${session}`).length;

// ── DNS, stood in: nothing answers ──
const dnsNone = async (name, type) => { throw Object.assign(new Error('none'), { code: type === 'A' ? 'ENOTFOUND' : 'ENODATA' }); };

// Every log line while the file runs, for the last test.
const logged = [];
const consoleWas = {};

let db;
let mail;
before(async () => {
  db = await freshDb();
  // A second run over the same database (npm run test:pg -- --twice) starts
  // from the desk's two tables empty: the lists here are of every sign-up.
  await db.query('delete from start_signups');
  await db.query('delete from start_state');
  // More payment pages are opened here than an hour brings (start-desk.test.js
  // has the limits on all of them together).
  store._setCapsForTest({ pagesHour: Infinity, listDay: Infinity });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  stand.base = `http://127.0.0.1:${server.address().port}`;
  mail = await startFakeMail({ provider: 'resend' });
  _setDnsForTest(dnsNone);
  for (const k of ['error', 'warn', 'log', 'info']) {
    consoleWas[k] = console[k];
    console[k] = (...a) => { logged.push(format(...a)); };
  }
});
after(async () => {
  Object.assign(console, consoleWas);
  store._setCapsForTest();
  _setDnsForTest(null);
  server.close();
  await mail.close();
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// The desk on, as on base.win's own server, where the control centre's key is known.
const deskUp = ({ email = false, notify = null } = {}) => {
  for (const k of SETTINGS) delete process.env[k];
  Object.assign(process.env, {
    START_DESK: 'on', START_STRIPE_KEY: LIVE_KEY, STRIPE_API_BASE: stand.base, BASE_FORM_ORIGINS: 'https://base.win,https://www.base.win',
    BASE_TWO_STEP_KEY: SEAL_KEY, BASE_PLATFORM_PUBKEY: PV.publicKey, BASE_OWN_URL: HQ,
  });
  if (email) Object.assign(process.env, { RESEND_API_KEY: 're_made_up_for_the_ops_test', RESEND_API_BASE: mail.url, MAIL_FROM: 'Desk Test <desk@example.org>' });
  if (notify !== null) process.env.START_NOTIFY_TO = notify;
};

// ── The control centre's calls ──
const signFor = (path, raw, over = {}) => signRequest({ signingKey: PV.signingKey, prefix: 'bw-ops.v1.', aud: HQ, method: 'POST', path, body: raw, ...over }).token;
// Every answer to a call here, for the last test.
const answers = [];
// One call as the control centre makes it, signed for exactly this call
// unless the test says otherwise. Every answer, whatever it is, lets no
// page read it: no CORS header, and not stored.
const ops = async (name, body, { raw, token, method = 'POST', query = '', sign = {}, more = {} } = {}) => {
  const path = name.startsWith('/') ? name : `/start/api/ops/${name}`;
  const bytes = raw ?? (body === undefined ? '' : JSON.stringify(body));
  const headers = { 'content-type': 'application/json', origin: 'https://base.win', ...more };
  const t = token === undefined ? signFor(path, bytes, { method, query, ...sign }) : token;
  if (t !== null) headers['x-base-token'] = t;
  const res = await app.request(`${path}${query ? `?${query}` : ''}`, { method, headers, body: ['GET', 'HEAD'].includes(method) ? undefined : bytes });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* no body */ }
  answers.push(`${[...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n${text}`);
  assert.equal(res.headers.get('access-control-allow-origin'), null, `${method} ${path}: no page is let in`);
  assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${path}: never stored`);
  // What a call sets going after its answer (payment pages closed) is done before the test goes on.
  await _closingSettledForTest();
  return { status: res.status, json, text };
};
const stateBody = (over = {}) => ({ mode: 'open', capacity: 25, breaker: false, preview_hash: null, taken: [], approve: [], refuse: [], ...over });

// ── The desk's own addresses, as the form and the progress page ask ──
let ipN = 0;
const ask = async (method, path, body) => {
  ipN += 1;
  const headers = { origin: 'https://base.win', 'x-forwarded-for': `10.9.${(ipN >> 8) & 255}.${ipN & 255}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  // What a request sets going after its answer (payment pages closed once
  // the control centre is quiet) is done before the test goes on.
  await store._quietSettledForTest();
  let json = null;
  try { json = JSON.parse(text); } catch { /* no body */ }
  return { status: res.status, json };
};
const status = async (s) => (await ask('GET', `/start/api/status?id=${s.id}&t=${s.t}`)).json;
const linkFor = async (s) => ask('POST', '/start/api/link', { id: s.id, t: s.t, k: s.k });
const stateOf = async (id) => (await store.rowById(db, id)).state;

// Sign-ups: this run's own addresses and emails, in letters and digits that
// spell no review word. Every applicant email and link used, for the last test.
const RUN = String(parseInt(runTag, 36) % 1e8);
let n = 0;
const emails = [];
const linkTokens = [];
const PHONE = '604-555-0100';
// Open, with places, as the control centre says it (written here directly).
const openDesk = () => db.query(
  `insert into start_state (id, mode, capacity, breaker, preview_hash, taken, said_at) values (1, 'open', 1000, false, null, '[]', $1)
   on conflict (id) do update set mode = 'open', capacity = 1000, breaker = false, preview_hash = null, taken = '[]', said_at = $1`,
  [new Date()],
);
// Through the form, to the payment page.
const signUp = async (over = {}) => {
  await openDesk();
  n += 1;
  const email = `avery+${RUN}-${n}@example.org`;
  emails.push(email);
  const r = await ask('POST', '/start/api/signup', {
    name: 'Avery Chen', email, phone: PHONE, org_name: 'Larkspur for Council', kind: 'candidate', office: 'City council', election_date: '2030-10-19',
    country: 'CA', region: 'BC', city: 'Surrey', slug: `t${RUN}-${n}`, tz: 'America/Vancouver', agree: true, terms_version: TERMS_VERSION,
    plan: 'free', first_use: ['people'], website: '', ...over,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const row = await store.rowById(db, r.json.id);
  return { id: r.json.id, t: r.json.t, k: r.json.k, slug: row.slug, email: row.email, session: row.stripe_session };
};
// As if it were made two minutes ago and nobody had asked since: the sweep's to see.
const age = (s) => db.query('update start_signups set created_at = $2, stripe_checked_at = $2 where id = $1', [s.id, new Date(Date.now() - 2 * MINUTE)]);
// A sign-up written straight in, in any state, with its t and k.
const rowIn = async (state, over = {}) => {
  n += 1;
  const id = store.newToken(16);
  const t = store.newToken(24);
  const k = store.newToken(24);
  const row = {
    id, state: 'checkout', slug: `o${RUN}-${n}`, kind: 'candidate', org_name: 'Larkspur for Council', office: 'City council', election_date: '2030-10-19',
    country: 'CA', region: 'BC', city: 'Surrey', tz: 'America/Vancouver', jurisdiction: 'bc-municipal', name: 'Avery Chen',
    email: `avery+${RUN}-o${n}@example.org`, phone: PHONE, first_use: ['people'], terms_version: TERMS_VERSION,
    status_hash: store.sha256hex(t), claim_hash: store.sha256hex(k), preview: false, ...over,
  };
  emails.push(row.email);
  await store.insertSignup(db, row, (over.created_at || new Date()).getTime());
  const paid = !['checkout', 'waitlist', 'expired', 'cancelled'].includes(state);
  await db.query(
    'update start_signups set state = $2, paid_at = $3, livemode = $4, review_why = $5, stripe_session = $6, stripe_checked_at = $7 where id = $1',
    [id, state, over.paid_at || (paid ? new Date() : null), over.livemode ?? (paid ? true : null),
      over.review_why || (state === 'review' ? 'card risk: elevated' : null), over.stripe_session || null, over.stripe_checked_at || null],
  );
  return { ...(await store.rowById(db, id)), t, k };
};
// Earlier tests' sign-ups, out of the way of the next one's lists.
const setAside = () => db.query(`update start_signups set state = 'refused' where state in ('paid', 'claiming', 'review')`);
const clearCheckouts = () => db.query(`update start_signups set state = 'expired' where state = 'checkout'`);
// A first sign-in link, as a ready server's set-up makes it.
const newLink = () => {
  const token = randomBytes(32).toString('hex');
  linkTokens.push(token);
  return { token, expires_at: new Date(Date.now() + 7 * DAY).toISOString() };
};
const own = (s) => `https://${s.slug}.base.win`;

test('off unless the desk is on, and never on the demo: every ops address is 404, signed or not', async () => {
  deskUp();
  const said = await store.readState(db);
  const everywhere = async (label) => {
    for (const name of ['state', 'paid', 'report', 'other']) {
      for (const token of [undefined, null]) {
        const r = await ops(name, stateBody(), { token });
        assert.equal(r.status, 404, `${label}: ${name}`);
        assert.deepEqual(r.json, { error: 'not here' }, `${label}: ${name}`);
      }
    }
  };
  delete process.env.START_DESK;
  await everywhere('unset');
  process.env.START_DESK = 'yes';
  await everywhere('anything but on');
  process.env.START_DESK = 'on';
  process.env.BASE_ENV = 'demo';
  await everywhere('the demo');
  assert.deepEqual(await store.readState(db), said, 'nothing said');
  deskUp();
  assert.equal((await ops('state', stateBody({ mode: 'off' }))).status, 200, 'on: it answers');
});

test('only the control centre: unsigned, a set-up token, another audience, a changed body, a replayed token and the rest are 401', async () => {
  deskUp();
  const body = stateBody({ mode: 'off' });
  const raw = JSON.stringify(body);
  const path = '/start/api/ops/state';
  assert.equal((await ops('state', body)).status, 200);
  const was = (await store.readState(db)).said_at.getTime();
  const refused = [
    ['no token', { token: null }],
    ['an empty token', { token: '' }],
    ['a ready server’s set-up token (bw-boot)', { sign: { prefix: 'bw-boot.v1.' } }],
    ['a ready server as the audience', { sign: { aud: BOOT_AUD } }],
    ['base.win as the audience', { sign: { aud: 'https://base.win' } }],
    ['another body', { token: signFor(path, JSON.stringify({ ...body, mode: 'open' })) }],
    ['another path', { token: signFor('/start/api/ops/paid', raw) }],
    ['another method', { sign: { method: 'PUT' } }],
    ['a query it was not signed with', { query: 'mode=open', sign: { query: '' } }],
    ['signed with a query not sent', { sign: { query: 'mode=open' } }],
    ['past its time', { sign: { nowMs: Date.now() - 5 * MINUTE } }],
    ['made ahead of its time', { sign: { nowMs: Date.now() + 5 * MINUTE } }],
    ['another key', { sign: { signingKey: 'another-signing-key-made-up-for-the-ops-test' } }],
  ];
  for (const [why, opt] of refused) {
    const r = await ops('state', body, opt);
    assert.equal(r.status, 401, why);
    assert.deepEqual(r.json, { error: 'not signed by base.win' }, why);
  }
  assert.equal((await store.readState(db)).said_at.getTime(), was, 'none of them said anything');
  // A token works once.
  const token = signFor(path, raw);
  assert.equal((await ops('state', body, { token })).status, 200);
  const again = await ops('state', body, { token });
  assert.equal(again.status, 401, 'the same token again');
  assert.deepEqual(again.json, { error: 'not signed by base.win' });
  // No key for the control centre here, or no address of its own: nothing is signed for this server.
  delete process.env.BASE_PLATFORM_PUBKEY;
  assert.equal((await ops('state', body)).status, 401, 'no BASE_PLATFORM_PUBKEY');
  deskUp();
  delete process.env.BASE_OWN_URL;
  assert.equal((await ops('state', body)).status, 401, 'no address of its own');
  deskUp();
  assert.equal((await ops('state', body)).status, 200);
});

test('anything but a post to one of the three is 404; over 64 KB is 413; a body not as the route takes it is 400', async () => {
  deskUp();
  for (const [method, name] of [['GET', 'state'], ['OPTIONS', 'state'], ['HEAD', 'paid'], ['PUT', 'report'], ['DELETE', 'paid'],
    ['POST', 'other'], ['POST', '/start/api/ops'], ['POST', '/start/api/ops/'], ['POST', '/start/api/ops/state/'], ['GET', '/start/api/ops/']]) {
    const r = await ops(name, ['GET', 'HEAD', 'OPTIONS'].includes(method) ? undefined : stateBody(), { method });
    assert.equal(r.status, 404, `${method} ${name}`);
    if (method !== 'HEAD') assert.deepEqual(r.json, { error: 'not here' }, `${method} ${name}`);
  }
  // 64 KB exactly is read (and refused for what is in it); a byte more is not read.
  const padded = (size) => {
    const bare = JSON.stringify({ limit: 1, pad: '' });
    return JSON.stringify({ limit: 1, pad: 'x'.repeat(size - bare.length) });
  };
  assert.equal(Buffer.byteLength(padded(OPS_BODY_MAX)), 64 * 1024);
  let r = await ops('paid', undefined, { raw: padded(OPS_BODY_MAX) });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /^body: .*pad/);
  r = await ops('paid', undefined, { raw: padded(OPS_BODY_MAX + 1) });
  assert.equal(r.status, 413);
  assert.deepEqual(r.json, { error: 'request too large' });
  // Not JSON, or not an object.
  for (const raw of ['not json', '', '[1]', 'null', '"a"', Buffer.from([0x7b, 0xff, 0x7d])]) {
    for (const name of ['state', 'paid', 'report']) {
      r = await ops(name, undefined, { raw });
      assert.equal(r.status, 400, `${name}: ${raw}`);
      assert.match(r.json.error, /^body: /, `${name}: ${raw}`);
    }
  }
  // What the control centre says, field by field.
  for (const [field, over] of [
    ['mode', { mode: 'closed' }], ['mode', { mode: undefined }], ['capacity', { capacity: 26 }], ['capacity', { capacity: -1 }],
    ['capacity', { capacity: 1.5 }], ['breaker', { breaker: 'no' }], ['preview_hash', { preview_hash: 'abc' }],
    ['preview_hash', { preview_hash: 'A'.repeat(64) }], ['taken', { taken: Array.from({ length: 1001 }, (_, i) => `name-${i}`) }],
    ['taken.0', { taken: ['two\nlines'] }], ['taken.0', { taken: ['x'.repeat(101)] }],
    ['approve', { approve: Array.from({ length: 21 }, () => store.newToken(16)) }], ['refuse.0', { refuse: ['not-an-id'] }],
    ['body', { more: true }],
  ]) {
    r = await ops('state', stateBody(over));
    assert.equal(r.status, 400, field);
    assert.ok(r.json.error.startsWith(`${field}: `), `${field}: ${r.json.error}`);
  }
  for (const [field, body] of [['limit', { limit: 6 }], ['limit', { limit: -1 }], ['limit', { limit: '1' }], ['body', { limit: 1, more: 1 }],
    ['want', { want: Array.from({ length: WANT_MAX + 1 }, () => store.newToken(16)) }], ['want', { want: store.newToken(16) }], ['want.1', { want: [store.newToken(16), 'not-an-id'] }],
    ['want.0', { limit: 0, want: [7] }]]) {
    r = await ops('paid', body);
    assert.equal(r.status, 400, field);
    assert.ok(r.json.error.startsWith(`${field}: `), `${field}: ${r.json.error}`);
  }
});

test('the control centre’s example call (platform-token-vector.json) is taken as it is, and the names in it are taken', async () => {
  deskUp();
  assert.equal(OPS_CASE.path, '/start/api/ops/state');
  // The example's own token is long past its time; the same bytes, signed now.
  const late = await ops('state', undefined, { raw: OPS_CASE.body, token: OPS_CASE.token });
  assert.equal(late.status, 401);
  const r = await ops('state', undefined, { raw: OPS_CASE.body });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  const s = await store.readState(db);
  assert.deepEqual([s.mode, s.capacity, s.breaker, s.preview_hash, s.taken], ['off', 0, false, null, ['jane-for-council']]);
  const check = await ask('GET', '/start/api/check-name?slug=jane-for-council');
  assert.deepEqual([check.json.available, check.json.problem], [false, W.taken]);
  // Kept as names: trimmed, in small letters, each once.
  await ops('state', stateBody({ mode: 'off', taken: [' Jane-For-Council ', 'jane-for-council', 'pool-a1b2', ''] }));
  assert.deepEqual((await store.readState(db)).taken, ['jane-for-council', 'pool-a1b2']);
});

test('state, then config: preview with its code; open with a live key; what it said over two minutes ago is a waitlist, over ten is closed', async () => {
  deskUp();
  const mode = async (query = '') => (await ask('GET', `/start/api/config${query}`)).json.mode;
  let r = await ops('state', stateBody({ mode: 'preview', preview_hash: store.sha256hex(PREVIEW_CODE) }));
  assert.equal(r.status, 200);
  assert.equal(await mode(), 'closed', 'preview, without its code');
  assert.equal(await mode('?preview=another-code'), 'closed', 'preview, another code');
  assert.equal(await mode(`?preview=${PREVIEW_CODE}`), 'preview', 'preview, its code');
  r = await ops('state', stateBody({ mode: 'open' }));
  assert.equal(await mode(), 'open', 'open, with a live key');
  const said = (await store.readState(db)).said_at.getTime();
  assert.ok(Math.abs(said - Date.now()) < 5000, 'said now, by this server’s clock');
  // Then the control centre falls silent.
  process.env.BASE_CLOCK_SHIFT_MS = String(2 * MINUTE + 1000);
  assert.equal(await mode(), 'waitlist', 'over two minutes old');
  process.env.BASE_CLOCK_SHIFT_MS = String(2 * MINUTE - 10_000);
  assert.equal(await mode(), 'open', 'under two minutes old');
  // Silent for ten minutes: nothing is taken at all, until it says again.
  process.env.BASE_CLOCK_SHIFT_MS = String(10 * MINUTE - 10_000);
  assert.equal(await mode(), 'waitlist', 'under ten minutes old');
  process.env.BASE_CLOCK_SHIFT_MS = String(10 * MINUTE + 1000);
  assert.equal(await mode(), 'closed', 'over ten minutes old');
  delete process.env.BASE_CLOCK_SHIFT_MS;
  assert.equal(await mode(), 'open');
  await ops('state', stateBody({ breaker: true }));
  assert.equal(await mode(), 'waitlist', 'sales paused');
  await ops('state', stateBody({ capacity: 0 }));
  assert.equal(await mode(), 'waitlist', 'no place free');
  await ops('state', stateBody({ mode: 'off' }));
  assert.equal(await mode(), 'closed', 'off');
  process.env.START_STRIPE_KEY = TEST_KEY;
  r = await ops('state', stateBody());
  assert.equal(r.json.desk.stripe, 'test');
  assert.equal(await mode(), 'waitlist', 'open never takes a test payment');
  assert.equal(await mode(`?preview=${PREVIEW_CODE}`), 'waitlist', 'open, with a code or without');
  // What the desk has, as the gate checks it.
  deskUp();
  r = await ops('state', stateBody());
  assert.deepEqual(r.json.desk, { stripe: 'live', turnstile: false, email: false, seal: true, origins: true, hops: 0, proxies: 1 });
  assert.deepEqual(Object.keys(r.json.counts), ['checkout', 'paid', 'review', 'claiming', 'claimed', 'waitlist', 'problem']);
  assert.ok(Object.values(r.json.counts).every((v) => Number.isInteger(v) && v >= 0));
  delete process.env.START_STRIPE_KEY;
  delete process.env.BASE_TWO_STEP_KEY;
  process.env.BASE_FORM_ORIGINS = '';
  Object.assign(process.env, { START_TURNSTILE_SITE_KEY: 'a-site-key-made-up', START_TURNSTILE_SECRET: 'a-secret-made-up' });
  Object.assign(process.env, { RESEND_API_KEY: 're_made_up_for_the_ops_test', RESEND_API_BASE: mail.url });
  r = await ops('state', stateBody());
  assert.deepEqual(r.json.desk, { stripe: 'missing', turnstile: true, email: true, seal: false, origins: false, hops: 0, proxies: 1 });
  assert.equal(await mode(), 'waitlist');
});

test('state also says how its call reached this server and how many proxies are trusted: two counts, never an address', async () => {
  deskUp();
  const desk = async (forwarded) => {
    const r = await ops('state', stateBody(), { more: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded } });
    assert.equal(r.status, 200);
    for (const part of String(forwarded || '').split(',').map((x) => x.trim()).filter(Boolean)) assert.ok(!r.text.includes(part), `${part} is not in the answer`);
    return r.json.desk;
  };
  const counts = async (forwarded) => { const d = await desk(forwarded); return [d.hops, d.proxies]; };
  assert.deepEqual(await counts(undefined), [0, 1], 'no forwarding header');
  assert.deepEqual(await counts('203.0.113.7'), [1, 1]);
  assert.deepEqual(await counts('203.0.113.7, 198.51.100.4'), [2, 1]);
  assert.deepEqual(await counts('2001:db8::7,203.0.113.7 , 198.51.100.4'), [3, 1]);
  assert.deepEqual(await counts(' , ,'), [0, 1], 'empty entries are none');
  assert.deepEqual(await counts(Array.from({ length: 10 }, (_, i) => `203.0.113.${i}`).join(', ')), [10, 1]);
  assert.deepEqual(await counts(Array.from({ length: 14 }, (_, i) => `203.0.113.${i}`).join(', ')), [10, 1], 'ten at the most');
  // proxies: what this server uses when it reads a visitor's address (lib/guard.js).
  // Always a whole number, whatever the setting holds.
  for (const [set, proxies] of [['2', 2], ['3', 3], ['0', 1], ['', 1], ['many', 1], ['2.7', 2], ['0.5', 1], ['-3', 1], ['Infinity', 1], ['1e400', 1]]) {
    process.env.BASE_TRUSTED_PROXIES = set;
    assert.deepEqual(await counts('203.0.113.7, 198.51.100.4'), [2, proxies], `BASE_TRUSTED_PROXIES=${set}`);
  }
  delete process.env.BASE_TRUSTED_PROXIES;
  const d = await desk('203.0.113.7');
  assert.deepEqual(Object.keys(d), ['stripe', 'turnstile', 'email', 'seal', 'origins', 'hops', 'proxies']);
  assert.ok(Number.isInteger(d.hops) && Number.isInteger(d.proxies));
});

test('once the desk stops selling (off, paused, or no place), the payment pages still open are closed: a few a call, the oldest first', async () => {
  deskUp();
  await clearCheckouts();
  await setAside();
  assert.equal(CLOSE_AT_ONCE, 5);
  const closes = (x) => stand.calls.filter((c) => c.method === 'POST' && c.path === `/v1/checkout/sessions/${x.session}/expire`).length;
  const open = [];
  for (let i = 0; i < 7; i += 1) {
    const x = await signUp();
    await db.query('update start_signups set created_at = $2 where id = $1', [x.id, new Date(Date.now() - (20 - i) * MINUTE)]);
    open.push(x);
  }
  const states = () => Promise.all(open.map((x) => stateOf(x.id)));
  // Selling: every page stays open.
  await ops('state', stateBody());
  await ops('state', stateBody({ capacity: 1 }));
  assert.deepEqual(await states(), Array(7).fill('checkout'));
  assert.deepEqual(open.map(closes), Array(7).fill(0));
  // The third was paid a moment ago: closing finds that out, and it is honoured.
  stand.pay(open[2].session);
  assert.equal((await ops('state', stateBody({ breaker: true }))).status, 200);
  assert.deepEqual(await states(), ['cancelled', 'cancelled', 'paid', 'cancelled', 'cancelled', 'checkout', 'checkout'], 'sales paused: the five oldest');
  assert.deepEqual(open.map(closes), [1, 1, 1, 1, 1, 0, 0]);
  const said = await status(open[0]);
  assert.deepEqual([said.state, said.message], ['cancelled', 'Payment cancelled. Nothing was charged.']);
  assert.equal(await store.slugHeld(db, open[0].slug), false, 'its address is free again');
  // The next call takes the next ones.
  await ops('state', stateBody({ capacity: 0 }));
  assert.deepEqual((await states()).slice(5), ['cancelled', 'cancelled'], 'no place');
  // Off.
  const late = await signUp();
  await ops('state', stateBody({ mode: 'off' }));
  assert.equal(await stateOf(late.id), 'cancelled', 'off');
  assert.equal(closes(late), 1);
  // Stripe can't be reached: the page stands, the call is answered, and the next call tries again.
  const stuck = await signUp();
  process.env.STRIPE_API_BASE = 'http://127.0.0.1:9';
  assert.equal((await ops('state', stateBody({ mode: 'off' }))).status, 200);
  assert.equal(await stateOf(stuck.id), 'checkout');
  process.env.STRIPE_API_BASE = stand.base;
  await ops('state', stateBody({ mode: 'off' }));
  assert.equal(await stateOf(stuck.id), 'cancelled');
});

test('approve and refuse: only a sign-up held for review moves; one in both lists is refused', async () => {
  deskUp();
  await setAside();
  const a = await rowIn('review');
  const b = await rowIn('review');
  const c = await rowIn('review');
  const d = await rowIn('paid');
  const e = await rowIn('checkout');
  const before = (await ops('state', stateBody())).json.counts;
  assert.deepEqual([before.review, before.paid], [3, 1]);
  const r = await ops('state', stateBody({ approve: [a.id, c.id, d.id, e.id, store.newToken(16)], refuse: [b.id, c.id] }));
  assert.equal(r.status, 200);
  assert.deepEqual(await Promise.all([a, b, c, d, e].map((x) => stateOf(x.id))), ['paid', 'refused', 'refused', 'paid', 'checkout']);
  assert.deepEqual([r.json.counts.review, r.json.counts.paid], [0, 2], 'counted after');
  // The progress page says what became of each.
  assert.deepEqual([(await status(a)).state, (await status(a)).message], ['paid', null]);
  assert.deepEqual([(await status(b)).state, (await status(b)).message], ['refused', W.refused]);
  // Said again: nothing more moves.
  await ops('state', stateBody({ approve: [b.id], refuse: [a.id] }));
  assert.deepEqual([await stateOf(a.id), await stateOf(b.id)], ['paid', 'refused']);
});

test('refuse also ends a sign-up stopped as a problem: its address is free, no link is handed over, its phone goes on the refused timetable; nothing else moves', async () => {
  deskUp();
  await setAside();
  // Stopped after it was set up (the desk still holds its link), and stopped before.
  const p = await rowIn('problem');
  await db.query('update start_signups set claimed_at = now(), link_sealed = $2, link_expires_at = $3, temp_origin = $4, problem = $5 where id = $1',
    [p.id, store.seal(newLink().token), new Date(Date.now() + 7 * DAY), TEMP, 'name taken']);
  const q = await rowIn('problem');
  const others = [await rowIn('paid'), await rowIn('claiming'), await rowIn('claimed'), await rowIn('live'), await rowIn('checkout')];
  assert.equal((await status(p)).link_ready, true, 'while a problem, its link is still its own');
  assert.equal(await store.slugHeld(db, p.slug), true, 'a problem holds its address');
  const before = (await ops('state', stateBody())).json.counts.problem;
  // Approve never moves a problem; refuse moves a problem and nothing else under way.
  let r = await ops('state', stateBody({ approve: [p.id, q.id], refuse: others.map((x) => x.id) }));
  assert.equal(r.status, 200);
  assert.deepEqual([await stateOf(p.id), await stateOf(q.id)], ['problem', 'problem']);
  assert.deepEqual(await Promise.all(others.map((x) => stateOf(x.id))), ['paid', 'claiming', 'claimed', 'live', 'checkout']);
  r = await ops('state', stateBody({ refuse: [p.id] }));
  assert.deepEqual([await stateOf(p.id), await stateOf(q.id)], ['refused', 'problem']);
  assert.equal(r.json.counts.problem, before - 1, 'counted after');
  // Its address is anyone's again.
  assert.equal(await store.slugHeld(db, p.slug), false);
  assert.deepEqual((await ask('GET', `/start/api/check-name?slug=${p.slug}`)).json, { ok: true, available: true, problem: null });
  // The progress page says what a refusal says, and no link is handed over.
  const st = await status(p);
  assert.deepEqual([st.state, st.message, st.link_ready, st.email], ['refused', W.refused, false, null]);
  const row = await store.rowById(db, p.id);
  assert.deepEqual([row.link_sealed, row.problem, row.phone], [null, 'name taken', PHONE], 'the link goes; the rest is as it was');
  assert.deepEqual((await linkFor(p)).json, { error: W.noLink });
  // The control centre hears it is no longer its to set up, and can report nothing on it.
  assert.deepEqual((await ops('paid', { limit: 0, want: [p.id, q.id] })).json.wanted.map((w) => [w.signup_id, w.state, 'details' in w]),
    [[p.id, 'refused', false], [q.id, 'problem', true]]);
  for (const body of [{ id: p.id, state: 'claimed', link: newLink(), live_origin: own(p) }, { id: p.id, state: 'live' }, { id: p.id, state: 'problem', problem: 'x' }]) {
    r = await ops('report', body);
    assert.equal(r.status, 409, body.state);
    assert.deepEqual(r.json, { error: W.ops.notNow('refused', body.state) });
  }
  // The phone: 30 days after it was refused, as for any refusal.
  const refusedAt = row.updated_at.getTime();
  await store.purge(db, refusedAt + 29 * DAY);
  assert.equal((await store.rowById(db, p.id)).phone, PHONE, '29 days on');
  await store.purge(db, refusedAt + 31 * DAY);
  assert.equal((await store.rowById(db, p.id)).phone, null, '31 days on');
  await db.query(`update start_signups set state = 'refused' where id = any($1)`, [[q.id, ...others.map((x) => x.id)]]);
});

test('the paid sweep: a payment made after the tab was closed is still seen; up to ten pages a call, each once', async () => {
  deskUp();
  await clearCheckouts();
  await setAside();
  // Paid, and nobody came back to the progress page.
  const s = await signUp();
  stand.pay(s.session);
  assert.equal((await ops('paid', { limit: 0 })).status, 200);
  assert.equal(await stateOf(s.id), 'checkout', 'under a minute old: the progress page’s to ask');
  assert.equal(reads(s.session), 0);
  await age(s);
  const r = await ops('paid', { limit: 0 });
  assert.equal(r.status, 200);
  assert.equal(await stateOf(s.id), 'paid', 'seen as paid');
  assert.equal(reads(s.session), 1);
  await ops('paid', { limit: 0 });
  assert.equal(reads(s.session), 1, 'paid: never asked again');
  // Asked by the progress page under a minute ago: not asked again here.
  const watched = await signUp();
  stand.pay(watched.session);
  await db.query('update start_signups set created_at = $2, stripe_checked_at = $3 where id = $1',
    [watched.id, new Date(Date.now() - 2 * MINUTE), new Date(Date.now() - 30_000)]);
  await ops('paid', { limit: 0 });
  assert.deepEqual([await stateOf(watched.id), reads(watched.session)], ['checkout', 0]);
  // Held for review, expired, and a page that never opened.
  const risky = await signUp();
  stand.pay(risky.session, { risk: 'elevated' });
  await age(risky);
  const gone = await signUp();
  stand.expire(gone.session);
  await age(gone);
  const never = await rowIn('checkout', { created_at: new Date(Date.now() - 2 * MINUTE) });
  await ops('paid', { limit: 0 });
  assert.deepEqual([await stateOf(risky.id), await stateOf(gone.id), await stateOf(never.id)], ['review', 'expired', 'expired']);
  // Stripe not reached: the call still answers, and the page waits for the next one.
  const down = await signUp();
  stand.pay(down.session);
  await age(down);
  stand.failRead = true;
  const lines = logged.length;
  assert.equal((await ops('paid', { limit: 0 })).status, 200);
  stand.failRead = false;
  assert.equal(await stateOf(down.id), 'checkout');
  assert.ok(logged.slice(lines).includes('start: a payment page wasn\'t checked in the paid sweep (answered 500)'), logged.slice(lines).join('\n'));
  await age(down);
  await ops('paid', { limit: 0 });
  assert.equal(await stateOf(down.id), 'paid');
  // At most ten a call, the longest unasked first; the rest on the next.
  await clearCheckouts();
  const many = [];
  for (let i = 0; i < 12; i += 1) {
    many.push(await rowIn('checkout', {
      created_at: new Date(Date.now() - 30 * MINUTE), stripe_session: stand.open().id, stripe_checked_at: new Date(Date.now() - (20 - i) * MINUTE),
    }));
  }
  await ops('paid', { limit: 0 });
  assert.deepEqual(many.map((m) => reads(m.stripe_session)), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
  await ops('paid', { limit: 0 });
  assert.deepEqual(many.map((m) => reads(m.stripe_session)), Array(12).fill(1));
  await clearCheckouts();
});

// A ready server's set-up body (routes/bootstrap.js v2), made from a row as the control centre makes it.
const setUpBody = (row) => ({
  v: 2, request_id: row.id, host: new URL(row.public_url).host, plan: 'free', kind: row.kind,
  campaign: { name: row.org_name, office: row.office, country: row.country, region: row.region, city: row.city, election_date: row.election_date },
  admin: row.admin, terms: row.terms,
  place: { tz: row.tz, province: row.province, city: row.city, jurisdiction: row.jurisdiction, public_url: row.public_url, ...(row.ward === true ? { map_scope: 'ward' } : {}) },
  first_use: row.first_use,
});

test('the paid rows, as a ready server is set up from them: oldest first, each handed out as claiming until it is reported', async () => {
  deskUp();
  await setAside();
  const ago = (m) => new Date(Date.now() - m * MINUTE);
  const bc = await rowIn('paid', { paid_at: ago(3), first_use: ['people', 'events'] });
  const on = await rowIn('paid', {
    kind: 'fundraising', org_name: 'Lantern Fund', office: null, election_date: null, region: 'ON', city: 'Ottawa', tz: 'America/Toronto',
    jurisdiction: 'none', phone: null, first_use: [], paid_at: ago(2), livemode: false,
  });
  const us = await rowIn('paid', {
    kind: 'organization', org_name: 'Cedar Street Neighbours', office: null, election_date: null, country: 'US', region: 'Washington', city: 'Seattle',
    tz: 'America/Los_Angeles', jurisdiction: 'none', paid_at: ago(1),
  });
  const held = await rowIn('review', { paid_at: ago(4), review_why: 'card risk: elevated' });
  let r = await ops('paid', { limit: 5 });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.deepEqual(r.json.rows.map((x) => x.id), [bc.id, on.id, us.id], 'oldest paid first');
  assert.deepEqual(r.json.rows[0], {
    id: bc.id, slug: bc.slug, kind: 'candidate', org_name: 'Larkspur for Council', office: 'City council', level: null, ward: false, election_date: '2030-10-19',
    country: 'CA', region: 'BC', city: 'Surrey', tz: 'America/Vancouver', jurisdiction: 'bc-municipal', province: 'BC',
    public_url: `https://${bc.slug}.base.win`, first_use: ['people', 'events'], admin: { name: 'Avery Chen', email: bc.email, phone: PHONE },
    terms: { version: TERMS_VERSION, accepted_at: bc.terms_at.toISOString() }, paid_at: bc.paid_at.toISOString(), livemode: true,
  });
  const [, o, u] = r.json.rows;
  assert.deepEqual([o.kind, o.jurisdiction, o.province, o.office, o.election_date, o.admin.phone, o.first_use, o.livemode],
    ['fundraising', 'none', 'ON', null, null, null, [], false]);
  assert.deepEqual([u.kind, u.jurisdiction, u.province, u.region, u.public_url], ['organization', 'none', null, 'Washington', `https://${us.slug}.base.win`]);
  assert.deepEqual(r.json.review, [{ id: held.id, slug: held.slug, org_name: 'Larkspur for Council', kind: 'candidate', review_why: 'card risk: elevated', paid_at: held.paid_at.toISOString() }]);
  assert.deepEqual(await Promise.all([bc, on, us, held].map((x) => stateOf(x.id))), ['claiming', 'claiming', 'claiming', 'review']);
  // A ready server's set-up takes the row as it comes (B.C.'s rules; the
  // rules for 'none' are the server's own to know).
  const setUp = bootstrapV2Input.safeParse(setUpBody(r.json.rows[0]));
  assert.ok(setUp.success, JSON.stringify(setUp.error?.issues));
  // Nothing the browser holds, nor the payment processor's own ids.
  const text = JSON.stringify(r.json);
  for (const x of [bc, on, us, held]) {
    for (const secret of [x.t, x.k, x.status_hash, x.claim_hash]) assert.ok(!text.includes(secret));
  }
  for (const key of ['status_hash', 'claim_hash', 'stripe_session', 'link_sealed', 'risk', 'preview', 'state']) assert.ok(!(key in r.json.rows[0]), key);
  // Handed out again until reported (a lost answer loses nothing); one a
  // call unless more are asked for, the one handed out longest ago first.
  r = await ops('paid', {});
  assert.deepEqual(r.json.rows.map((x) => x.id), [bc.id]);
  r = await ops('paid', {});
  assert.deepEqual(r.json.rows.map((x) => x.id), [on.id], 'the next one, not the same one again');
  r = await ops('paid', { limit: 0 });
  assert.deepEqual([r.json.rows, r.json.review.map((x) => x.id)], [[], [held.id]]);
  // A newer paid sign-up comes ahead of those already handed out: one the
  // control centre is stuck on never keeps it waiting.
  const later = await rowIn('paid');
  r = await ops('paid', {});
  assert.deepEqual(r.json.rows.map((x) => x.id), [later.id], 'a new one first');
  assert.equal(await stateOf(later.id), 'claiming');
  const latest = await rowIn('paid');
  r = await ops('paid', { limit: 5 });
  assert.deepEqual(r.json.rows.map((x) => x.id), [latest.id, us.id, bc.id, on.id, later.id]);
  assert.deepEqual(await Promise.all([bc, on, us, later, latest].map((x) => stateOf(x.id))), Array(5).fill('claiming'));
  // Reported: never handed out again.
  for (const x of [bc, on, us, later, latest]) {
    assert.deepEqual((await ops('report', { id: x.id, state: 'problem', problem: 'set aside by the test' })).json, { ok: true });
  }
  assert.deepEqual((await ops('paid', { limit: 5 })).json.rows, []);
});

test('want: where the sign-ups the control centre is working on stand now, with their details only while there is set-up left to do', async () => {
  deskUp();
  await setAside();
  await clearCheckouts();
  assert.equal(WANT_MAX, 6);
  const paid = await rowIn('paid');
  // Handed out once, as ever: its details as the hand-out gives them.
  const handed = (await ops('paid', { limit: 1 })).json;
  assert.deepEqual(handed.rows.map((x) => x.id), [paid.id]);
  assert.deepEqual(handed.wanted, [], 'not asked: an empty list');
  const problem = await rowIn('problem');
  const claimed = await rowIn('claimed');
  const live = await rowIn('live');
  const unknown = store.newToken(16);
  const waiting = await rowIn('paid');
  const before = (await db.query('select id, state, updated_at from start_signups order by id')).rows;
  let r = await ops('paid', { limit: 0, want: [paid.id, unknown, problem.id, claimed.id, paid.id, live.id] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.rows, [], 'limit 0: nothing handed out');
  assert.deepEqual(r.json.wanted.map((w) => [w.signup_id, w.state, Object.keys(w)]), [
    [paid.id, 'claiming', ['signup_id', 'state', 'details']],
    [problem.id, 'problem', ['signup_id', 'state', 'details']],
    [claimed.id, 'claimed', ['signup_id', 'state']],
    [live.id, 'live', ['signup_id', 'state']],
  ], 'in the order asked, each once; one the desk doesn’t know is left out');
  assert.deepEqual(r.json.wanted[0].details, handed.rows[0], 'exactly a hand-out’s entry');
  assert.deepEqual(Object.keys(r.json.wanted[1].details), Object.keys(handed.rows[0]));
  assert.deepEqual([r.json.wanted[1].details.id, r.json.wanted[1].details.admin.email], [problem.id, problem.email]);
  // Every other state: the state alone.
  const others = [];
  for (const state of ['review', 'refused', 'cancelled', 'expired', 'waitlist', 'checkout']) others.push(await rowIn(state));
  r = await ops('paid', { limit: 0, want: others.map((x) => x.id) });
  assert.deepEqual(r.json.wanted, others.map((x, i) => ({ signup_id: x.id, state: ['review', 'refused', 'cancelled', 'expired', 'waitlist', 'checkout'][i] })));
  r = await ops('paid', { limit: 0, want: [waiting.id] });
  assert.deepEqual(r.json.wanted, [{ signup_id: waiting.id, state: 'paid' }], 'paid and not handed out: asking hands nothing out');
  // Asking changed no row.
  const now = (await db.query('select id, state, updated_at from start_signups where id = any($1) order by id', [before.map((x) => x.id)])).rows;
  assert.deepEqual(now, before);
  // Nothing the browser holds comes with it.
  const text = JSON.stringify((await ops('paid', { limit: 0, want: [paid.id, problem.id] })).json);
  for (const x of [paid, problem]) for (const secret of [x.t, x.k, x.status_hash, x.claim_hash]) assert.ok(!text.includes(secret));
  // With a limit, the hand-out goes on as ever beside it.
  r = await ops('paid', { limit: 1, want: [claimed.id, waiting.id] });
  assert.deepEqual(r.json.rows.map((x) => x.id), [waiting.id]);
  assert.deepEqual(r.json.wanted.map((w) => [w.signup_id, w.state, 'details' in w]), [[claimed.id, 'claimed', false], [waiting.id, 'claiming', true]]);
  // And the sweep still runs.
  const s = await signUp();
  stand.pay(s.session);
  await age(s);
  r = await ops('paid', { limit: 0, want: [s.id] });
  assert.deepEqual(r.json.wanted, [{ signup_id: s.id, state: 'paid' }]);
  await setAside();
});

test('reports: set up, then /link gives the temporary address; live, then its own; each only from where it may come', async () => {
  deskUp();
  await setAside();
  await clearCheckouts();
  const s = await signUp();
  stand.pay(s.session);
  await age(s);
  let r = await ops('paid', { limit: 5 });
  assert.deepEqual(r.json.rows.map((x) => x.id), [s.id]);
  let st = await status(s);
  assert.deepEqual([st.state, st.step, st.link_ready], ['claiming', 1, false]);
  const first = newLink();
  r = await ops('report', { id: s.id, state: 'claimed', link: first, temp_origin: `${TEMP}/`, live_origin: own(s) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  let row = await store.rowById(db, s.id);
  assert.equal(row.state, 'claimed');
  assert.ok(row.claimed_at instanceof Date);
  assert.deepEqual([row.temp_origin, row.live_origin, row.problem], [TEMP, own(s), null]);
  assert.equal(row.link_expires_at.toISOString(), first.expires_at);
  assert.ok(!row.link_sealed.includes(first.token), 'kept sealed');
  assert.equal(store.unseal(row.link_sealed), first.token);
  st = await status(s);
  assert.deepEqual([st.state, st.step, st.link_ready, st.message], ['claimed', 3, true, null]);
  r = await linkFor(s);
  assert.deepEqual(r.json, { ok: true, url: `${TEMP}/reset#t=${first.token}`, temporary: true, emailed: false });
  const read = (await store.rowById(db, s.id)).link_read_at;
  assert.ok(read instanceof Date);
  // Handed over once. The same report again (its answer was lost) brings
  // the link the desk holds already: it is as read as it was, and is not
  // handed over a second time.
  r = await linkFor(s);
  assert.equal(r.status, 410);
  assert.deepEqual(r.json, { error: W.linkGivenNoEmail });
  r = await ops('report', { id: s.id, state: 'claimed', link: first, temp_origin: `${TEMP}/`, live_origin: own(s) });
  assert.deepEqual(r.json, { ok: true });
  row = await store.rowById(db, s.id);
  assert.equal(row.link_read_at.getTime(), read.getTime(), 'the same link, still read');
  assert.equal(store.unseal(row.link_sealed), first.token);
  assert.deepEqual((await linkFor(s)).json, { error: W.linkGivenNoEmail });
  st = await status(s);
  assert.deepEqual([st.state, st.step, st.link_ready, st.message], ['claimed', 3, false, W.linkGivenNoEmail]);
  // The desk lets go of a link an hour after it was handed over (the
  // purge). The same report after that is still the same link, known by
  // the time it runs out: it stays handed over.
  await store.purge(db, Date.now() + 2 * 60 * MINUTE);
  assert.equal((await store.rowById(db, s.id)).link_sealed, null, 'let go of');
  r = await ops('report', { id: s.id, state: 'claimed', link: first, temp_origin: `${TEMP}/`, live_origin: own(s) });
  assert.deepEqual(r.json, { ok: true });
  row = await store.rowById(db, s.id);
  assert.equal(row.link_read_at.getTime(), read.getTime(), 'the same link, still read');
  assert.deepEqual([(await linkFor(s)).status, (await status(s)).link_ready], [410, false], 'not handed over a second time');
  // Its own address answers. The link that went out is not handed over again.
  r = await ops('report', { id: s.id, state: 'live' });
  assert.deepEqual(r.json, { ok: true });
  row = await store.rowById(db, s.id);
  assert.equal(row.state, 'live');
  assert.ok(row.live_at instanceof Date);
  assert.equal((await linkFor(s)).status, 410);
  st = await status(s);
  assert.deepEqual([st.state, st.step, st.link_ready], ['live', 4, false]);
  await ops('report', { id: s.id, state: 'live', live_origin: own(s) });
  assert.equal((await store.rowById(db, s.id)).live_at.getTime(), row.live_at.getTime(), 'live once');
  // A new link once live (the first no longer works): still live, not read yet.
  const second = newLink();
  r = await ops('report', { id: s.id, state: 'claimed', link: second, live_origin: own(s) });
  assert.deepEqual(r.json, { ok: true });
  row = await store.rowById(db, s.id);
  assert.deepEqual([row.state, row.link_read_at, row.temp_origin], ['live', null, null]);
  assert.equal((await status(s)).link_ready, true, 'a new link is there to hand over');
  assert.deepEqual((await linkFor(s)).json, { ok: true, url: `${own(s)}/reset#t=${second.token}`, temporary: false, emailed: false });
  assert.equal((await linkFor(s)).status, 410, 'and it, too, once');

  // Where each may come from.
  const waiting = await signUp();
  const held = await rowIn('review');
  const gone = await rowIn('expired');
  const link = newLink();
  for (const [why, body, code, error] of [
    ['no such sign-up', { id: store.newToken(16), state: 'live' }, 404, W.ops.noSuchSignup],
    ['set up before it is paid', { id: waiting.id, state: 'claimed', link, live_origin: own(waiting) }, 409, W.ops.notNow('checkout', 'claimed')],
    ['set up while held for review', { id: held.id, state: 'claimed', link, live_origin: own(held) }, 409, W.ops.notNow('review', 'claimed')],
    ['live before it is paid', { id: waiting.id, state: 'live' }, 409, W.ops.notNow('checkout', 'live')],
    ['a problem with a page that expired', { id: gone.id, state: 'problem', problem: 'x' }, 409, W.ops.notNow('expired', 'problem')],
    ['a problem once live', { id: s.id, state: 'problem', problem: 'name taken' }, 409, W.ops.notNow('live', 'problem')],
    ['another address as its own', { id: s.id, state: 'live', live_origin: 'https://another.base.win' }, 400, W.ops.notItsAddress(s.slug)],
  ]) {
    r = await ops('report', body);
    assert.equal(r.status, code, why);
    assert.deepEqual(r.json, { error }, why);
  }
  assert.deepEqual([await stateOf(waiting.id), await stateOf(held.id), await stateOf(gone.id), await stateOf(s.id)], ['checkout', 'review', 'expired', 'live']);
  // Bodies not as the route takes them.
  const id = s.id;
  for (const [field, body] of [
    ['link', { id, state: 'claimed', live_origin: own(s) }],
    ['live_origin', { id, state: 'claimed', link }],
    ['link', { id, state: 'live', link }],
    ['link.token', { id, state: 'claimed', link: { ...link, token: 'too-short' }, live_origin: own(s) }],
    ['link.token', { id, state: 'claimed', link: { ...link, token: `${'a'.repeat(63)}+` }, live_origin: own(s) }],
    ['link.expires_at', { id, state: 'claimed', link: { ...link, expires_at: 'next week' }, live_origin: own(s) }],
    ['link', { id, state: 'claimed', link: { ...link, more: 1 }, live_origin: own(s) }],
    ['temp_origin', { id, state: 'claimed', link, temp_origin: 'http://pool-a1b2c3.example.test' }],
    ['temp_origin', { id, state: 'claimed', link, temp_origin: `${TEMP}/field` }],
    ['temp_origin', { id, state: 'claimed', link, temp_origin: 'https://someone:pw@pool-a1b2c3.example.test' }],
    ['temp_origin', { id, state: 'claimed', link, temp_origin: 'pool-a1b2c3.example.test' }],
    ['problem', { id, state: 'problem', problem: 'x'.repeat(201) }],
    ['state', { id, state: 'paid' }],
    ['id', { id: 'not-an-id', state: 'live' }],
    ['body', { id, state: 'live', more: 1 }],
  ]) {
    r = await ops('report', body);
    assert.equal(r.status, 400, `${field}: ${JSON.stringify(body).slice(0, 90)}`);
    assert.ok(r.json.error.startsWith(`${field}: `), `${field}: ${r.json.error}`);
  }
  // Nothing to seal the link with here: 503, and nothing changes.
  const third = await rowIn('claiming');
  delete process.env.BASE_TWO_STEP_KEY;
  r = await ops('report', { id: third.id, state: 'claimed', link, temp_origin: TEMP, live_origin: own(third) });
  assert.equal(r.status, 503);
  assert.deepEqual(r.json, { error: W.ops.noSeal });
  deskUp();
  assert.deepEqual([await stateOf(third.id), (await store.rowById(db, third.id)).link_sealed], ['claiming', null]);
  // Stopped: the progress page says so. Stopped again: the words as said
  // last. Then set up after all.
  r = await ops('report', { id: third.id, state: 'problem', problem: 'name taken' });
  assert.deepEqual(r.json, { ok: true });
  st = await status(third);
  assert.deepEqual([st.state, st.message, st.link_ready], ['problem', W.problem, false]);
  await ops('report', { id: third.id, state: 'problem', problem: '  the address\nis taken  ' });
  assert.deepEqual([await stateOf(third.id), (await store.rowById(db, third.id)).problem], ['problem', 'the address is taken']);
  r = await ops('report', { id: third.id, state: 'claimed', link, temp_origin: TEMP, live_origin: own(third) });
  assert.deepEqual(r.json, { ok: true });
  row = await store.rowById(db, third.id);
  assert.deepEqual([row.state, row.problem], ['claimed', null]);
  assert.equal((await linkFor(third)).json.url, `${TEMP}/reset#t=${link.token}`);
});

test('a new link once live is kept for a day after it was made, not cut the hour it arrives; one said to last over 7 days is refused', async () => {
  deskUp();
  const at = Date.now();
  // Live for three days, its first link long blanked; then a new link.
  const s = await rowIn('claiming');
  await ops('report', { id: s.id, state: 'claimed', link: newLink(), live_origin: own(s) });
  await ops('report', { id: s.id, state: 'live' });
  await db.query('update start_signups set live_at = $2, link_sealed = null where id = $1', [s.id, new Date(at - 3 * DAY)]);
  const fresh = newLink();
  assert.deepEqual((await ops('report', { id: s.id, state: 'claimed', link: fresh, live_origin: own(s) })).json, { ok: true });
  await store.purge(db, at + 60 * MINUTE);
  assert.equal((await linkFor(s)).json.url, `${own(s)}/reset#t=${fresh.token}`, 'an hour on: still there for the browser that paid');
  await db.query('update start_signups set link_read_at = null where id = $1', [s.id]);
  await store.purge(db, at + DAY - MINUTE);
  assert.ok((await store.rowById(db, s.id)).link_sealed, 'not yet a day old');
  await store.purge(db, at + DAY + MINUTE);
  assert.equal((await store.rowById(db, s.id)).link_sealed, null, 'a day after it was made, unread: blanked');
  // The first link, as before: a day after live.
  const t = await rowIn('claiming');
  await ops('report', { id: t.id, state: 'claimed', link: newLink(), live_origin: own(t) });
  await ops('report', { id: t.id, state: 'live' });
  await store.purge(db, at + DAY - MINUTE);
  assert.ok((await store.rowById(db, t.id)).link_sealed, 'live under a day');
  await store.purge(db, at + DAY + MINUTE);
  assert.equal((await store.rowById(db, t.id)).link_sealed, null, 'live over a day');
  // A link said to last longer than a first sign-in link does: refused, nothing kept.
  const u = await rowIn('claiming');
  const long = { token: newLink().token, expires_at: new Date(at + 8 * DAY).toISOString() };
  const r = await ops('report', { id: u.id, state: 'claimed', link: long, live_origin: own(u) });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error: W.ops.linkTooLong });
  assert.deepEqual([await stateOf(u.id), (await store.rowById(db, u.id)).link_sealed], ['claiming', null]);
  const seven = { token: newLink().token, expires_at: new Date(at + 7 * DAY + 30 * MINUTE).toISOString() };
  assert.deepEqual((await ops('report', { id: u.id, state: 'claimed', link: seven, live_origin: own(u) })).json, { ok: true }, '7 days, and the clocks a little apart');
});

test('the applicant’s email: when first set up, with the link /link gives, in plain words; and again for each new link, never twice for one', async () => {
  deskUp({ email: true });
  mail.reset();
  await setAside();
  await clearCheckouts();
  const sends = () => mail.calls.filter((c) => c.method === 'POST' && c.path === '/emails').length;
  const s = await signUp();
  stand.pay(s.session);
  await age(s);
  await ops('paid', { limit: 5 });
  const link = newLink();
  const body = { id: s.id, state: 'claimed', link, temp_origin: TEMP, live_origin: own(s) };
  assert.deepEqual((await ops('report', body)).json, { ok: true });
  await _mailSettledForTest();
  const mine = mail.sent.filter((m) => m.to === s.email);
  assert.equal(mine.length, 1);
  const [m] = mine;
  assert.equal(m.subject, 'Your base.win workspace is ready');
  assert.equal(m.key, `start-ready-${s.id}-${linkMark(link.token)}`);
  assert.match(linkMark(link.token), /^[0-9a-f]{16}$/);
  assert.ok(!m.key.includes(link.token), 'the key never holds the link');
  assert.equal(m.from, 'Desk Test <desk@example.org>');
  // The link, with the word that this server emails each link too: the
  // page that took it then keeps no key (front-pages.test.js).
  const handed = (await linkFor(s)).json;
  assert.deepEqual(handed, { ok: true, url: `${TEMP}/reset#t=${link.token}`, temporary: true, emailed: true });
  const { url } = handed;
  const { text } = m.body;
  assert.ok(text.startsWith('Hi Avery,\n'), text);
  assert.ok(text.includes('Your base.win workspace for Larkspur for Council is ready.'));
  assert.ok(text.includes(`Set your password here. The link works once, within 7 days:\n${url}\n`), 'the link /link gives');
  assert.ok(text.includes('a code from an authenticator app on your phone'));
  assert.ok(text.includes(`at a temporary address while ${s.slug}.base.win is being connected`));
  assert.ok(text.includes(`sign in at https://${s.slug}.base.win with the same password and code`));
  assert.deepEqual(partnersIn(`${m.subject}\n${text}`), [], 'no outside service named');
  assert.doesNotMatch(text, /minute|hour|payment processor|stripe|resend/i, 'no time promised but the link’s 7 days');
  assert.equal(m.body.html, undefined, 'plain text');
  // The authenticator line holds while a new organization's server starts
  // with two-step sign-in required.
  assert.equal(twoStepByDefault({ BASE_ENV: 'production' }), true);
  // The same report again (its answer was lost): the link the desk already
  // holds, and no second email.
  const sent = sends();
  assert.deepEqual((await ops('report', body)).json, { ok: true });
  await _mailSettledForTest();
  assert.equal(sends(), sent, 'the same link: nothing more');
  // Nor once the desk has let go of the link it handed over (the purge).
  await store.purge(db, Date.now() + 2 * 60 * MINUTE);
  assert.equal((await store.rowById(db, s.id)).link_sealed, null);
  assert.deepEqual((await ops('report', body)).json, { ok: true });
  await _mailSettledForTest();
  assert.equal(sends(), sent, 'still the same link: nothing more');
  assert.equal((await linkFor(s)).status, 410);
  // A new link (the first no longer works): emailed, saying so.
  const link2 = newLink();
  assert.deepEqual((await ops('report', { ...body, link: link2 })).json, { ok: true });
  await _mailSettledForTest();
  assert.equal(sends(), sent + 1, 'a new link: one more');
  const second = mail.sent.filter((x) => x.to === s.email).at(-1);
  assert.equal(second.subject, 'A new link for your base.win workspace');
  assert.equal(second.key, `start-ready-${s.id}-${linkMark(link2.token)}`);
  assert.notEqual(second.key, m.key, 'a key for each link');
  const url2 = (await linkFor(s)).json.url;
  assert.equal(url2, `${TEMP}/reset#t=${link2.token}`);
  assert.ok(second.body.text.startsWith('Hi Avery,\n'));
  assert.ok(second.body.text.includes('Here is a new link for your base.win workspace for Larkspur for Council. It replaces the earlier link, which no longer works.'));
  assert.ok(second.body.text.includes(`Set your password here. The link works once, within 7 days:\n${url2}\n`), 'the new link, as /link gives it');
  assert.ok(!second.body.text.includes(link.token), 'never the earlier link');
  assert.ok(!second.body.text.includes('is ready.'), 'not the first email again');
  assert.deepEqual(partnersIn(`${second.subject}\n${second.body.text}`), []);
  assert.doesNotMatch(second.body.text, /minute|hour|payment processor|stripe|resend/i);
  // The applicant's own words are words, never a second link: a first name
  // or an organization's name written like a web address is left out, and
  // the only links are the one to set a password and the address chosen.
  const linksIn = (t) => t.match(/[\p{L}\p{N}-]+[.。][\p{L}]{2,}[^\s]*/gu);
  for (const again of [false, true]) {
    const plain = readyEmail({ name: 'Avery Chen', orgName: 'Larkspur for Council', slug: 'larkspur', url: 'https://larkspur.base.win/reset#t=abc', where: 'live', again }).text;
    for (const [name, orgName] of [['example.org/verify now', 'Confirm at example.org/login today'], ['Avery', 'Example.ORG'], ['ｅｘａｍｐｌｅ．ｏｒｇ', 'example。org'], ['Avery', 'see example.org']]) {
      const said = readyEmail({ name, orgName, slug: 'larkspur', url: 'https://larkspur.base.win/reset#t=abc', where: 'live', again }).text;
      assert.doesNotMatch(said, /example/i, `${name} / ${orgName}`);
      assert.deepEqual(linksIn(said), linksIn(plain), 'no link but base.win’s own');
      assert.ok(said.includes(again ? 'Here is a new link for your base.win workspace. It replaces' : 'Your base.win workspace is ready.'), said);
    }
    assert.ok(readyEmail({ name: 'example.org', orgName: 'x', slug: 'larkspur', url: 'u', where: 'live', again }).text.startsWith('Hi there,\n'));
    // Names with a full stop in them stay as they are.
    for (const [name, orgName] of [['J.R. Tolkien', 'Jane & Co. for Ward 3'], ['Dr. Chen', 'St. Paul’s Neighbours Assn.'], ['Avery', 'U.S. Friends of B.C. Parks']]) {
      const said = readyEmail({ name, orgName, slug: 'larkspur', url: 'u', where: 'live', again }).text;
      assert.ok(said.startsWith(`Hi ${name.split(' ')[0]},\n`), said);
      assert.ok(said.includes(` for ${orgName}`), said);
    }
  }
  // That one again, and live: nothing more. A third link, once live: one more.
  await ops('report', { ...body, link: link2 });
  await ops('report', { id: s.id, state: 'live' });
  await _mailSettledForTest();
  assert.equal(sends(), sent + 1);
  const link3 = newLink();
  await ops('report', { ...body, link: link3 });
  await _mailSettledForTest();
  assert.equal(sends(), sent + 2);
  const third = mail.sent.filter((x) => x.to === s.email).at(-1);
  assert.equal(third.subject, 'A new link for your base.win workspace');
  assert.ok(third.body.text.includes(`\n${own(s)}/reset#t=${link3.token}\n`), 'at its own address now');
  // The sender itself never sends one key twice (the stand-in keeps to that, as the real one does).
  assert.equal(new Set(mail.sent.filter((x) => x.to === s.email).map((x) => x.key)).size, 3);

  // With no temporary address: the link is to <slug>.base.win, which may not answer yet.
  const c = await rowIn('claiming');
  const cl = newLink();
  await ops('report', { id: c.id, state: 'claimed', link: cl, live_origin: own(c) });
  await _mailSettledForTest();
  const toC = mail.sent.find((x) => x.to === c.email).body.text;
  assert.ok(toC.includes(`\n${own(c)}/reset#t=${cl.token}\n`));
  assert.ok(toC.includes(`${c.slug}.base.win is still being connected. If the link doesn't open yet, try it again a little later.`));
  assert.equal((await linkFor(c)).json.url, `${own(c)}/reset#t=${cl.token}`);
  // Already live when first set up: its own address, and nothing about connecting.
  const l = await rowIn('claiming');
  await ops('report', { id: l.id, state: 'live' });
  const ll = newLink();
  await ops('report', { id: l.id, state: 'claimed', link: ll, temp_origin: TEMP, live_origin: own(l) });
  await _mailSettledForTest();
  const toL = mail.sent.find((x) => x.to === l.email).body.text;
  assert.ok(toL.includes(`\n${own(l)}/reset#t=${ll.token}\n`));
  assert.ok(toL.includes(`Once your password is set, you sign in at https://${l.slug}.base.win.`));
  assert.doesNotMatch(toL, /temporary|being connected/);
  for (const t of [toC, toL]) assert.deepEqual(partnersIn(t), []);

  // No sender on this server: nothing sent, and the report is taken all the same.
  deskUp();
  const q = await rowIn('claiming');
  let before = sends();
  assert.deepEqual((await ops('report', { id: q.id, state: 'claimed', link: newLink(), temp_origin: TEMP, live_origin: own(q) })).json, { ok: true });
  await _mailSettledForTest();
  assert.equal(sends(), before);
  assert.equal(await stateOf(q.id), 'claimed');
  // The sender says no: the report is taken; the log says the address and
  // the sender's word, nothing more.
  deskUp({ email: true });
  mail.fail(500);
  const f = await rowIn('claiming');
  const lines = logged.length;
  before = sends();
  assert.deepEqual((await ops('report', { id: f.id, state: 'claimed', link: newLink(), temp_origin: TEMP, live_origin: own(f) })).json, { ok: true });
  await _mailSettledForTest();
  mail.fail(false);
  assert.equal(sends(), before + 1);
  assert.deepEqual(logged.slice(lines), [`start: the ready email for ${f.slug}.base.win wasn't sent (failed)`]);
});

test('the progress page is told where the link will be emailed: only with the sign-up’s own token, only while it waits, only where email can be sent', async () => {
  deskUp({ email: true });
  await setAside();
  await clearCheckouts();
  const s = await signUp();
  assert.equal((await status(s)).email, null, 'unpaid: not yet');
  stand.pay(s.session);
  await db.query('update start_signups set stripe_checked_at = null where id = $1', [s.id]);
  let st = await status(s);
  assert.deepEqual([st.state, st.email, st.message], ['paid', s.email, null]);
  // Without its token, nothing at all.
  const other = await signUp();
  const wrong = await ask('GET', `/start/api/status?id=${s.id}&t=${other.t}`);
  assert.equal(wrong.status, 404);
  assert.ok(!JSON.stringify(wrong.json).includes(s.email));
  // Waiting a while: the words promise the email this server can send.
  await db.query('update start_signups set paid_at = $2 where id = $1', [s.id, new Date(Date.now() - 4 * MINUTE)]);
  st = await status(s);
  assert.deepEqual([st.email, st.message], [s.email, "We have your payment. Your workspace is being made; this can take a while. We'll email you when it's ready."]);
  for (const state of ['review', 'claiming']) {
    await db.query('update start_signups set state = $2 where id = $1', [s.id, state]);
    assert.equal((await status(s)).email, s.email, state);
  }
  // Once the link is there, and ever after: no longer. Nor for one that
  // stopped as a problem: its page promises no email, and says how to write.
  await db.query(`update start_signups set state = 'problem' where id = $1`, [s.id]);
  st = await status(s);
  assert.deepEqual([st.email, st.message], [null, "Setting up is taking longer than it should. We've been told. If you haven't heard from us, write to go@base.win."]);
  for (const state of ['claimed', 'live', 'refused']) {
    await db.query('update start_signups set state = $2 where id = $1', [s.id, state]);
    assert.equal((await status(s)).email, null, state);
  }
  // A server that can't send email promises none.
  await db.query(`update start_signups set state = 'paid' where id = $1`, [s.id]);
  deskUp();
  st = await status(s);
  assert.deepEqual([st.email, st.message], [null, W.paidWaitingNoEmail]);
  await setAside();
  await clearCheckouts();
});

test('the owner’s notices: paid, held for review, stopped and set up, once each; never the applicant’s name, email or phone', async () => {
  deskUp({ email: true, notify: 'Owner@Example.org, second@example.org; not-an-address' });
  mail.reset();
  await setAside();
  await clearCheckouts();
  const OWNERS = ['owner@example.org', 'second@example.org'];
  const notices = () => mail.sent.filter((m) => OWNERS.includes(m.to));
  const subjects = () => notices().map((m) => `${m.to} ${m.subject}`).sort();
  const phone = '604-555-0199';
  const a = await signUp({ phone });
  stand.pay(a.session);
  await age(a);
  const b = await rowIn('checkout', {
    kind: 'organization', org_name: 'Cedar Street Neighbours', office: null, election_date: null, country: 'US', region: 'Washington', city: 'Seattle',
    tz: 'America/Los_Angeles', jurisdiction: 'none', phone, created_at: new Date(Date.now() - 2 * MINUTE), stripe_session: stand.open().id,
  });
  stand.pay(b.stripe_session, { risk: 'elevated' });
  await ops('paid', { limit: 0 });
  await _mailSettledForTest();
  assert.deepEqual(subjects(), [
    `owner@example.org Sign-up held for review: ${b.slug}.base.win`, `owner@example.org Sign-up paid: ${a.slug}.base.win`,
    `second@example.org Sign-up held for review: ${b.slug}.base.win`, `second@example.org Sign-up paid: ${a.slug}.base.win`,
  ]);
  const paid = notices().find((m) => m.subject.startsWith('Sign-up paid'));
  assert.equal(paid.body.text, [
    `${a.slug}.base.win`, 'Organization: Larkspur for Council', 'Kind: Election campaign (candidate)', 'State: Paid. It waits for a ready server.',
    '', "The Sign-ups page of base.win's control centre has the rest.",
  ].join('\n'));
  assert.ok(notices().find((m) => m.subject.includes('review')).body.text.includes('\nKind: Nonprofit or advocacy group\n'));
  assert.notEqual(paid.key, notices().find((m) => m.to === 'second@example.org' && m.subject === paid.subject).key, 'a key for each address');
  // Once: the progress page, the sweep, approving, refusing and live tell nobody.
  await status(a);
  await ops('paid', { limit: 0 });
  await ops('state', stateBody({ approve: [b.id] }));
  const refusedOne = await rowIn('review');
  await ops('state', stateBody({ refuse: [refusedOne.id] }));
  await _mailSettledForTest();
  assert.equal(notices().length, 4);
  // Stopped (once, however often it is said), then set up, then live.
  await ops('report', { id: a.id, state: 'problem', problem: 'name taken' });
  await ops('report', { id: a.id, state: 'problem', problem: 'name still taken' });
  await ops('report', { id: a.id, state: 'claimed', link: newLink(), live_origin: own(a) });
  await ops('report', { id: a.id, state: 'live' });
  // A new link later on goes to the applicant; the owner has heard already.
  await ops('report', { id: a.id, state: 'claimed', link: newLink(), live_origin: own(a) });
  await _mailSettledForTest();
  assert.equal(mail.sent.filter((m) => m.to === a.email).length, 2, 'the applicant: each link');
  assert.deepEqual(subjects().filter((x) => x.includes(a.slug)), [
    `owner@example.org Sign-up paid: ${a.slug}.base.win`, `owner@example.org Sign-up set up: ${a.slug}.base.win`,
    `owner@example.org Sign-up stopped: ${a.slug}.base.win`, `second@example.org Sign-up paid: ${a.slug}.base.win`,
    `second@example.org Sign-up set up: ${a.slug}.base.win`, `second@example.org Sign-up stopped: ${a.slug}.base.win`,
  ]);
  assert.ok(notices().find((m) => m.subject.startsWith('Sign-up stopped')).body.text.includes('State: Setting up stopped. It needs a person.'));
  // Nothing of the applicant's own in any of them, nor the link.
  for (const m of notices()) {
    const all = JSON.stringify(m.body);
    for (const secret of [a.email, b.email, 'Avery', 'Chen', phone, PHONE, ...linkTokens]) assert.ok(!all.includes(secret), `${m.subject}: ${secret}`);
    assert.deepEqual(partnersIn(m.body.text), []);
  }
  // Nobody to tell, or no way to tell them: nothing sent.
  for (const set of [
    () => { process.env.START_NOTIFY_TO = ''; },
    () => { process.env.START_NOTIFY_TO = 'not-an-address'; },
    () => deskUp({ notify: 'owner@example.org' }),
  ]) {
    set();
    const count = mail.calls.length;
    const x = await rowIn('claiming');
    await ops('report', { id: x.id, state: 'problem', problem: 'name taken' });
    await _mailSettledForTest();
    assert.equal(mail.calls.length, count);
  }
});

test('the list: the owner is told when it passes ten sign-ups and when it is full, each once in a day, with nothing about anyone on it', async () => {
  deskUp({ email: true, notify: 'Owner@Example.org' });
  mail.reset();
  await db.query(`delete from start_signups where state = 'waitlist'`);
  assert.deepEqual([store.WAITLIST_TELL, store.WAITLIST_MAX], [10, 2000]);
  // No place: every sign-up goes on the list.
  await ops('state', stateBody({ capacity: 0 }));
  const join = async (over = {}) => {
    n += 1;
    const email = over.email || `avery+${RUN}-w${n}@example.org`;
    emails.push(email);
    return ask('POST', '/start/api/signup', {
      name: 'Avery Chen', email, phone: PHONE, org_name: 'Larkspur for Council', kind: 'candidate', office: 'City council', election_date: '2030-10-19',
      country: 'CA', region: 'BC', city: 'Surrey', slug: `w${RUN}-${n}`, tz: 'America/Vancouver', agree: true, terms_version: TERMS_VERSION,
      plan: 'free', first_use: ['people'], website: '',
    });
  };
  const listed = async () => Number((await db.query(`select count(*)::int as n from start_signups where state = 'waitlist'`)).rows[0].n);
  const notices = async () => { await _mailSettledForTest(); return mail.sent.filter((m) => m.to === 'owner@example.org'); };
  const tries = async () => { await _mailSettledForTest(); return mail.calls.filter((c) => c.method === 'POST' && c.path === '/emails').length; };
  for (let i = 0; i < 10; i += 1) assert.deepEqual((await join()).json, { ok: true, waitlist: true });
  assert.deepEqual([await listed(), (await notices()).length], [10, 0], 'ten: nobody is told yet');
  // The eleventh: told, once.
  const eleventh = `avery+${RUN}-eleventh@example.org`;
  assert.deepEqual((await join({ email: eleventh })).json, { ok: true, waitlist: true });
  let sent = await notices();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Waitlist: more than 10 sign-ups');
  assert.equal(sent[0].body.text, [
    'The waitlist at base.win/start now holds more than 10 sign-ups.', '', 'Nothing emails the people on the list by itself, and they were told so: they check base.win/start, or write to go@base.win.', '',
    "The Sign-ups page of base.win's control centre shows how many are on it.",
  ].join('\n'));
  const today = new Date().toISOString().slice(0, 10);
  assert.match(sent[0].key, new RegExp(`^start-list-over-${today}-[0-9a-f]{8}$`));
  // More of them, and the same email again: nothing more is sent, or tried.
  await join();
  await join({ email: eleventh });
  assert.deepEqual([await listed(), (await notices()).length, await tries()], [12, 1, 1]);
  // Down to ten and past it again the same day: one of a kind in a day.
  await db.query(`delete from start_signups where id in (select id from start_signups where state = 'waitlist' and email <> $1 limit 2)`, [eleventh]);
  await join();
  assert.deepEqual([await listed(), (await notices()).length], [11, 1]);
  // Another day: its own notice.
  tellOwnerOfList('over', { tell: store.WAITLIST_TELL, max: store.WAITLIST_MAX, at: Date.now() + DAY });
  assert.equal((await notices()).length, 2);
  // Full: told when the last place is taken, not for each one turned away after.
  await db.query(
    `insert into start_signups (id, state, slug, kind, org_name, country, city, tz, jurisdiction, name, email, first_use, terms_version, terms_at, status_hash, claim_hash)
     select 'fill-${RUN}-' || lpad(g::text, 8, '0'), 'waitlist', t.slug, t.kind, t.org_name, t.country, t.city, t.tz, t.jurisdiction, t.name, 'fill+${RUN}-' || g || '@example.org',
            t.first_use, t.terms_version, t.terms_at, t.status_hash, t.claim_hash
       from start_signups t, generate_series(1, $2::int) g where t.email = $1 and t.state = 'waitlist'`,
    [eleventh, store.WAITLIST_MAX - 1 - (await listed())],
  );
  assert.equal(await listed(), store.WAITLIST_MAX - 1);
  const before = await tries();
  assert.deepEqual((await join()).json, { ok: true, waitlist: true });
  sent = (await notices()).filter((m) => m.subject.includes('full'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Waitlist full: base.win/start');
  assert.equal(sent[0].body.text, [
    'The waitlist at base.win/start is full: it holds 2,000 sign-ups, and takes no more. Someone who tries to join is told so, and asked to write to go@base.win. A place on the list is deleted after 180 days.',
    '', 'Nothing emails the people on the list by itself, and they were told so: they check base.win/start, or write to go@base.win.', '', "The Sign-ups page of base.win's control centre shows how many are on it.",
  ].join('\n'));
  assert.match(sent[0].key, new RegExp(`^start-list-full-${today}-[0-9a-f]{8}$`));
  assert.equal(await tries(), before + 1);
  const full = await join();
  assert.equal(full.status, 409);
  assert.deepEqual(full.json, { error: W.waitlistFull });
  assert.deepEqual((await join({ email: eleventh })).json, { ok: true, waitlist: true }, 'one already on it keeps its place');
  assert.deepEqual([await listed(), await tries()], [store.WAITLIST_MAX, before + 1], 'nobody is told again');
  // What the control centre is told: the count, as before.
  assert.equal((await ops('state', stateBody({ capacity: 0 }))).json.counts.waitlist, store.WAITLIST_MAX);
  // Nothing about anyone on the list in any of them.
  for (const m of await notices()) {
    const all = JSON.stringify(m.body) + m.subject + m.key;
    for (const secret of [eleventh, 'Avery', 'Chen', PHONE, 'Larkspur', `w${RUN}`]) assert.ok(!all.includes(secret), `${m.subject}: ${secret}`);
    assert.deepEqual(partnersIn(m.body.text), []);
  }
  // Nobody to tell, or no way to tell them: nothing sent.
  await db.query(`delete from start_signups where state = 'waitlist'`);
  for (const set of [() => { process.env.START_NOTIFY_TO = ''; }, () => deskUp({ notify: 'owner@example.org' })]) {
    set();
    const count = mail.calls.length;
    await db.query(`delete from start_signups where id in (select id from start_signups where state = 'waitlist' limit 1)`);
    for (let i = (await listed()); i < 11; i += 1) assert.deepEqual((await join()).json, { ok: true, waitlist: true });
    await _mailSettledForTest();
    assert.equal(mail.calls.length, count);
  }
  await db.query(`delete from start_signups where state = 'waitlist'`);
});

test('no answer or log line gives away a link, the sealed link, or an applicant’s email or phone', async () => {
  const sealed = (await db.query('select link_sealed from start_signups where link_sealed is not null')).rows.map((r) => r.link_sealed);
  assert.ok(sealed.length > 0 && linkTokens.length > 0, 'links were reported');
  assert.ok(logged.length > 0, 'something was said in the log');
  for (const text of answers) {
    for (const secret of [...linkTokens, ...sealed]) assert.ok(!text.includes(secret), `an answer holds ${secret.slice(0, 8)}…`);
  }
  for (const line of logged) {
    for (const secret of [...linkTokens, ...sealed, ...emails, PHONE, '604-555-0199']) assert.ok(!line.includes(secret), `the log holds ${secret.slice(0, 8)}…: ${line.slice(0, 120)}`);
    assert.doesNotMatch(line, /#t=|bw-ops\.v1\./, line.slice(0, 120));
  }
});

test('a paid row carries its level, and the rules that follow: federal anywhere in Canada, provincial in B.C.', async () => {
  await setAside();
  const ago = (m) => new Date(Date.now() - m * MINUTE);
  const fed = await rowIn('paid', { level: 'federal', region: 'ON', city: 'Ottawa', tz: 'America/Toronto', office: 'Member of Parliament', paid_at: ago(3) });
  const prov = await rowIn('paid', { level: 'provincial', office: 'MLA', paid_at: ago(2) });
  const elsewhere = await rowIn('paid', { level: 'provincial', region: 'ON', paid_at: ago(1) });
  const r = await ops('paid', { limit: 5 });
  assert.deepEqual(r.json.rows.map((x) => [x.id, x.level, x.jurisdiction, x.province]),
    [[fed.id, 'federal', 'federal', 'ON'], [prov.id, 'provincial', 'bc-provincial', 'BC'], [elsewhere.id, 'provincial', 'none', 'ON']]);
  // The ready server's set-up takes each as it comes.
  for (const row of r.json.rows) {
    const setUp = bootstrapV2Input.safeParse(setUpBody(row));
    assert.ok(setUp.success, JSON.stringify(setUp.error?.issues));
  }
});

test('a ward seat: the paid row says so, and only then does the set-up carry where the map starts', async () => {
  await setAside();
  const ago = (m) => new Date(Date.now() - m * MINUTE);
  const ward = await rowIn('paid', { level: 'municipal', ward: true, office: 'City council, Ward 3', paid_at: ago(2) });
  const city = await rowIn('paid', { level: 'municipal', paid_at: ago(1) });
  const r = await ops('paid', { limit: 5 });
  assert.deepEqual(r.json.rows.map((x) => [x.id, x.ward]), [[ward.id, true], [city.id, false]]);
  const [wardBody, cityBody] = r.json.rows.map(setUpBody);
  assert.equal(wardBody.place.map_scope, 'ward');
  assert.ok(!('map_scope' in cityBody.place), 'every other sign-up’s set-up is as it was');
  for (const b of [wardBody, cityBody]) {
    const setUp = bootstrapV2Input.safeParse(b);
    assert.ok(setUp.success, JSON.stringify(setUp.error?.issues));
  }
  assert.equal(bootstrapV2Input.safeParse({ ...wardBody, place: { ...wardBody.place, map_scope: 'country' } }).success, false, 'only a ward is said at sign-up');
});
