// Nothing leaves the demo, and off the demo nothing is different.
//
// On the demo where every visitor has a private sample of their own
// (server/lib/demoguard.js): every call the server makes with fetch is
// refused and counted, whatever its host: there is no list of hosts the
// demo may call; the two paths that do not use fetch, a ladder's "send to a web
// address" (node:https) and the mail DNS check (node:dns), are refused too,
// and open nothing; email and texts answer "Demo: not sent".
//
// On a client's server, on staging and on the demo as it is today (one
// shared sample): fetch is the very function it was, the request path never
// enters the demo's scope and never asks the gate anything, a job is run as
// it always was, and the senders say what they said.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { bothNames } from '../../shared/old-names.js';

const { freshDb, fromNothing, Client } = await import('./helpers.js');
const { app } = await import('../index.js');
// Sign-up is closed on the demo (routes/auth.js): a test's campaign there is made as a visitor's sample is.
const { bareSample } = await import('./demo-helpers.js');
const { DEMO_KEYS, DEMO_MAP_KEYS, demoOn, lockDemo, demoState, egressRefused, onEgressRefused, DEMO_NOT_SENT, _unlockDemoForTest } = await import('../lib/demoguard.js');
const { scopeEntered, sandboxOver, sandboxId, keepScope } = await import('../lib/demoscope.js');
const { holdsAsked } = await import('../lib/democaps.js');
const { gateLooked } = await import('../lib/demogate.js');
const { isDemoAccount, isDemoUser, onDemo } = await import('../lib/demo.js');
const { sendEmail, NO_PROVIDER } = await import('../lib/mail/index.js');
const { sendText } = await import('../lib/notify.js');
const { dmarcOf, _setResolverForTest } = await import('../lib/mail/dns.js');
const { postHook, answerEntry, lookupProblem, _setResolverForTest: setHookResolver } = await import('../ext/ladders/webhook.js');
const { sendHook } = await import('../ext/ladders/engine.js');
const { registerJob, enqueueJob, runDueJobs } = await import('../lib/jobs.js');
const { hookSaid } = await import('../../web/src/components/LaddersWords.js');

const SETTINGS = ['BASE_ENV', 'NODE_ENV', 'RENDER', 'DEMO_SANDBOXES', 'DEMO_EGRESS', 'BASE_SAMPLE', 'BASE_DEMO_EMAIL', 'BASE_FRAME_HOSTS', 'BASE_BRAND', 'LADDER_WEBHOOK_API_BASE',
  'TWILIO_API_BASE', 'BASE_SANDBOX_TO', ...DEMO_KEYS.flatMap(bothNames), ...DEMO_MAP_KEYS];
let kept; let db;
const realFetch = globalThis.fetch;
// fetch as the server finds it: a stand-in that writes down what reached it.
let reached;
const standIn = async (input) => { reached.push(String(input?.url || input)); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
beforeEach(async () => {
  kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  for (const k of SETTINGS) delete process.env[k];
  process.env.BASE_BRAND = 'base';
  reached = [];
  globalThis.fetch = standIn;
  db = await freshDb();
  await fromNothing(db);
  await db.query('drop schema if exists demo_meta cascade');
});
afterEach(() => {
  _unlockDemoForTest();
  _setResolverForTest(null);
  globalThis.fetch = realFetch;
  for (const k of SETTINGS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
});
const lock = async (more = {}) => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' }, more);
  assert.equal(await lockDemo(db), null);
  assert.equal(demoOn(), true);
};
// The servers that are not the demo in that mode, each set and "started".
const ELSEWHERE = {
  production: { BASE_ENV: 'production' },
  'production, with the demo’s switch typed by mistake': { BASE_ENV: 'production', DEMO_SANDBOXES: 'on' },
  staging: { BASE_ENV: 'staging', BASE_DEMO_EMAIL: 'demo@base.win', BASE_FRAME_HOSTS: 'https://base.win' },
  'the demo as it is today (one shared sample)': { BASE_ENV: 'demo', BASE_DEMO_EMAIL: 'demo@base.win', BASE_FRAME_HOSTS: 'https://base.win' },
};
const elsewhere = async (name) => {
  // Another server is another process: nothing of a lock is carried over.
  _unlockDemoForTest();
  for (const k of SETTINGS) delete process.env[k];
  Object.assign(process.env, { BASE_BRAND: 'base' }, ELSEWHERE[name]);
  assert.equal(await lockDemo(db), null, name);
  assert.equal(demoOn(), false, name);
};
const OUTSIDE = ['https://api.twilio.com/2010-04-01/Accounts/AC0/Messages.json', 'https://api.resend.com/emails', 'https://api.stripe.com/v1/checkout/sessions',
  'https://www.googleapis.com/oauth2/v3/userinfo', 'https://api.callhub.io/v1/contacts/', 'https://us1.api.mailchimp.com/3.0/lists', 'https://fonts.googleapis.com/css2?family=Inter',
  'https://geocoder.api.gov.bc.ca/addresses.json', 'http://127.0.0.1:9/anything', 'http://localhost:3200/api/health'];

test('on the demo every call to the outside is refused before it is made, and counted by host', async () => {
  await lock();
  assert.notEqual(globalThis.fetch, standIn, 'fetch is wrapped');
  const told = [];
  onEgressRefused((host) => told.push(host));
  for (const url of OUTSIDE) {
    const host = new URL(url).hostname;
    await assert.rejects(fetch(url, { method: 'POST', body: 'x' }), { message: `demo: outside call refused ${host}` }, url);
    await assert.rejects(fetch(new URL(url)), /demo: outside call refused/, `${url} as a URL`);
    await assert.rejects(fetch(new Request(url)), /demo: outside call refused/, `${url} as a Request`);
  }
  await assert.rejects(fetch('not an address'), { message: 'demo: outside call refused unknown' });
  assert.deepEqual(reached, [], 'nothing reached fetch itself');
  const counts = egressRefused();
  assert.equal(counts['api.twilio.com'], 3);
  assert.equal(counts['api.stripe.com'], 3);
  assert.equal(counts.unknown, 1);
  assert.equal(told.length, OUTSIDE.length * 3 + 1, 'each refusal is told (the demo’s counts)');
  assert.ok(told.every((h) => !/\//.test(h)), 'the host’s name only, never an address or what was sent');
  assert.equal(demoState().refused, OUTSIDE.length * 3 + 1);
  assert.equal((await (await app.request('/api/health')).json()).demo.refused, OUTSIDE.length * 3 + 1);
});

test('no setting opens a host to fetch: the demo’s fetch calls no outside service, maps included, whatever DEMO_EGRESS says (the map has its own door: demo-map.test.js)', async () => {
  await lock({ DEMO_EGRESS: 'tiles.example.org, maps.googleapis.com' });
  for (const url of ['https://tiles.example.org/12/1/2.png', 'https://maps.googleapis.com/maps/api/staticmap', 'https://tile.googleapis.com/v1/2dtiles/1/1/1']) {
    await assert.rejects(fetch(url), /demo: outside call refused/, url);
  }
  assert.deepEqual(reached, [], 'nothing reached fetch itself');
  assert.ok(!('egress' in demoState()), 'and health lists no hosts, because there are none');
});

test('once locked, a setting that appears later never opens the gate, the senders, or the two paths that skip fetch', async () => {
  await lock();
  const c = new Client();
  assert.equal((await bareSample(c, db)).status, 201);
  process.env.RESEND_API_KEY = 're_made_up_for_the_test';
  process.env.TWILIO_FROM = '+16045550199';
  assert.equal(demoOn(), true);
  const looked = gateLooked();
  assert.equal((await c.get('/api/auth/me')).json.org.env, 'demo');
  assert.ok(gateLooked() > looked, 'the gate still looks at every signed-in request');
  assert.deepEqual(await sendEmail({ to: 'someone@example.org', subject: 'Hello', text: 'Hi' }), { sent: false, status: 'queued', detail: 'Demo: not sent' });
  assert.deepEqual(await sendText({ to: '+16045550100', body: 'Hi' }), { sent: false, status: 'queued', detail: 'Demo: not sent' });
  assert.deepEqual(await dmarcOf('mail.example.org'), { found: null, why: 'demo' });
  assert.deepEqual(await postHook({ url: 'https://hooks.example.org/base', body: '{}', secret: 'whsec_made_up_for_the_test', key: 'k1' }), { ok: false, final: true, why: 'demo' });
  assert.deepEqual(await sendHook({ url: 'https://hooks.example.org/base', body: '{}', secret: 'whsec_made_up_for_the_test', key: 'k1' }), { ok: false, final: true, why: 'demo' }, 'the ladder’s own way to it too');
  assert.deepEqual(reached, []);
  assert.equal((await (await app.request('/api/health')).json()).demo.keys, 2, 'health counts the settings; it never names them');
});

test('off the demo, fetch is the very function it was', async () => {
  for (const name of Object.keys(ELSEWHERE)) {
    await elsewhere(name);
    assert.equal(globalThis.fetch, standIn, name);
    assert.equal((await fetch('https://api.resend.com/emails')).status, 200, name);
    assert.deepEqual(egressRefused(), {}, name);
  }
  assert.equal(reached.length, Object.keys(ELSEWHERE).length);
});

// ── The paths that do not use fetch ──
// Every way out through node:http, node:https and the name lookup, counted.
const watchSockets = () => {
  const was = { http: http.request, https: https.request, lookup: dns.lookup };
  const seen = { requests: 0, lookups: 0 };
  http.request = (...a) => { seen.requests += 1; return was.http(...a); };
  https.request = (...a) => { seen.requests += 1; return was.https(...a); };
  dns.lookup = (...a) => { seen.lookups += 1; return was.lookup(...a); };
  return { seen, stop: () => { http.request = was.http; https.request = was.https; dns.lookup = was.lookup; } };
};
const HOOK = { url: 'https://hooks.example.org/base', body: '{"event":"ladder.step"}', secret: 'whsec_made_up_for_the_test', key: 'k1' };

test('on the demo a ladder’s "send to a web address" opens nothing: no request, no name looked up; the step says Demo: not sent', async () => {
  await lock();
  const toldHook = [];
  onEgressRefused((what) => toldHook.push(what));
  const w = watchSockets();
  try {
    const res = await postHook(HOOK);
    assert.deepEqual(res, { ok: false, final: true, why: 'demo' });
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 });
    // The test stand-in for a receiver is not a way round it.
    process.env.LADDER_WEBHOOK_API_BASE = 'http://127.0.0.1:9';
    assert.deepEqual(await postHook(HOOK), { ok: false, final: true, why: 'demo' });
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 });
    // Final: the job is not tried again. What the log and the screen say.
    const entry = answerEntry(res);
    assert.deepEqual(entry, { result: 'failed', reason: 'refused', why: 'demo', tries: 1 });
    assert.equal(hookSaid(entry), DEMO_NOT_SENT);
    // What a visitor typed as the address is never kept or told: the count is by kind.
    assert.deepEqual(egressRefused(), { 'web-address': 2 });
    // Saving a step, or "Send a test", checks the name behind the address everywhere else. Not here.
    delete process.env.LADDER_WEBHOOK_API_BASE;
    let asked = 0;
    setHookResolver(async () => { asked += 1; return [{ address: '93.184.215.14', family: 4 }]; });
    assert.equal(await lookupProblem(HOOK.url), null);
    assert.equal(asked, 0, 'no name is looked up');
    assert.equal(await lookupProblem('http://hooks.example.org/base'), 'The address must start with https://', 'its words are still checked');
    assert.deepEqual(egressRefused(), { 'web-address': 3 });
    assert.deepEqual(toldHook, ['web-address', 'web-address', 'web-address'], 'the demo’s counts are told the kind, never the typed host');
    await elsewhere('production');
    assert.equal(await lookupProblem(HOOK.url), null);
    assert.equal(asked, 1, 'a client’s server looks the name up, as before');
  } finally { w.stop(); setHookResolver(null); }
});

test('off the demo the lock changes nothing in the sender; a ladder still sends nothing from staging or the shared demo, by the server’s name', async () => {
  const got = [];
  const receiver = http.createServer((req, res) => { got.push(`${req.method} ${req.url}`); req.resume(); res.writeHead(204).end(); });
  await new Promise((ok) => receiver.listen(0, '127.0.0.1', ok));
  try {
    for (const name of Object.keys(ELSEWHERE)) {
      await elsewhere(name);
      process.env.LADDER_WEBHOOK_API_BASE = `http://127.0.0.1:${receiver.address().port}`;
      assert.deepEqual(await postHook(HOOK), { ok: true, status: 204 }, name);
    }
    assert.deepEqual(got, Object.keys(ELSEWHERE).map(() => 'POST /base'));
    // The ladder's own way to that sender, for a step and for "Send a test"
    // (ladders/engine.js sendHook): a client's server sends; staging and
    // the demo, whichever kind of demo, make no call at all.
    const w = watchSockets();
    try {
      for (const name of Object.keys(ELSEWHERE)) {
        await elsewhere(name);
        process.env.LADDER_WEBHOOK_API_BASE = `http://127.0.0.1:${receiver.address().port}`;
        const server = ELSEWHERE[name].BASE_ENV;
        const before = { got: got.length, requests: w.seen.requests };
        if (server === 'production') {
          assert.deepEqual(await sendHook(HOOK), { ok: true, status: 204 }, name);
          assert.equal(got.length, before.got + 1, name);
        } else {
          const res = await sendHook(HOOK);
          assert.deepEqual(res, { ok: false, final: true, why: server }, name);
          assert.deepEqual([got.length, w.seen.requests], [before.got, before.requests], `${name}: nothing was opened`);
          assert.deepEqual(answerEntry(res), { result: 'failed', reason: 'refused', why: server, tries: 1 }, 'final: not tried again');
          assert.equal(hookSaid(answerEntry(res)), server === 'demo' ? DEMO_NOT_SENT : 'Staging: not sent');
        }
        assert.deepEqual(egressRefused(), {}, `${name}: only the locked demo counts refusals`);
      }
      assert.equal(w.seen.lookups, 0);
    } finally { w.stop(); }
  } finally { await new Promise((ok) => receiver.close(ok)); }
});

test('on the demo the mail DNS check looks nothing up: not checked, never "not found"; off the demo it asks as before', async () => {
  let asked = 0;
  _setResolverForTest(async () => { asked += 1; return [['v=DMARC1; p=none']]; });
  await lock();
  assert.deepEqual(await dmarcOf('mail.example.org'), { found: null, why: 'demo' });
  assert.equal(asked, 0);
  assert.equal(egressRefused().dns, 1);
  for (const name of Object.keys(ELSEWHERE)) {
    await elsewhere(name);
    assert.deepEqual(await dmarcOf('mail.example.org'), { found: true, at: '_dmarc.mail.example.org', value: 'v=DMARC1; p=none' }, name);
  }
  assert.equal(asked, Object.keys(ELSEWHERE).length);
});

test('email and texts: "Demo: not sent" on the demo; off it, what they said before, to who staging and the shared demo may reach', async () => {
  const mail = { to: 'someone@example.org', subject: 'Hello', text: 'Hi' };
  await lock();
  assert.deepEqual(await sendEmail(mail), { sent: false, status: 'queued', detail: 'Demo: not sent' });
  assert.deepEqual(await sendText({ to: '+16045550100', body: 'Hi' }), { sent: false, status: 'queued', detail: 'Demo: not sent' });
  assert.deepEqual(reached, []);
  for (const name of Object.keys(ELSEWHERE)) {
    await elsewhere(name);
    // Staging and the shared demo reach only who BASE_SANDBOX_TO names
    // (lib/sandbox.js): to anyone else the send is held, sender or none.
    const held = { staging: 'Staging: not sent', demo: 'Demo: not sent' }[ELSEWHERE[name].BASE_ENV];
    if (held) {
      assert.deepEqual(await sendEmail(mail), { sent: false, status: 'queued', detail: held }, name);
      assert.deepEqual(await sendText({ to: '+16045550100', body: 'Hi' }), { sent: false, status: 'queued', detail: held }, name);
      process.env.BASE_SANDBOX_TO = 'someone@example.org, +16045550100';
    }
    assert.deepEqual(await sendEmail(mail), { sent: false, status: 'queued', detail: NO_PROVIDER }, name);
    assert.deepEqual(await sendText({ to: '+16045550100', body: 'Hi' }),
      { sent: false, status: 'queued', detail: 'no SMS provider configured (set TWILIO_ACCOUNT_SID/AUTH_TOKEN/FROM)' }, name);
    // With a sender set up, a client's server and staging send (to the stand-in here).
    Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC0', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+16045550199' });
    const sent = await sendText({ to: '+16045550100', body: 'Hi' });
    assert.equal(sent.sent, true, `${name}: ${JSON.stringify(sent)}`);
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) delete process.env[k];
  }
  assert.equal(reached.length, Object.keys(ELSEWHERE).length);
});

// ── The request path ──
let probes = 0;
registerJob('demo.guard.probe', async () => { probes += 1; });

test('off the demo the request path is a pure pass-through: the gate asks nothing, the scope is never entered, a job runs as it did', async () => {
  for (const name of Object.keys(ELSEWHERE)) {
    await elsewhere(name);
    await fromNothing(db);
    const before = { entered: scopeEntered(), looked: gateLooked(), held: holdsAsked() };
    // A signed-in member reads, writes, and reads a public page; a visitor with no sign-in asks too.
    const c = new Client();
    assert.equal((await c.signup()).status, 201, name);
    // Made on production it starts with two-step sign-in required of the
    // desk (lib/setup.js; twostep-default.test.js): off here.
    await db.query(`update workspaces set settings = settings - 'twoStepRequired'`);
    assert.equal((await c.get('/api/auth/me')).status, 200);
    assert.equal((await c.action('person.create', { name: 'Sample Person' })).status, 200, name);
    assert.equal((await c.get('/api/persons')).status, 200);
    assert.equal((await new Client().get('/api/auth/setup')).status, 200);
    assert.equal((await app.request('/api/health')).status, 200);
    await app.request('/login', { headers: { cookie: c.cookie } });
    // A background job for the campaign.
    const ws = (await c.get('/api/auth/me')).json.workspace.id;
    const ran = probes;
    await enqueueJob(db, { workspaceId: ws, kind: 'demo.guard.probe' });
    assert.deepEqual(await runDueJobs(db, { workspaceId: ws }), { ran: 1, failed: 0 });
    assert.equal(probes, ran + 1);
    assert.deepEqual({ entered: scopeEntered(), looked: gateLooked(), held: holdsAsked() }, before, `${name}: the gate asked nothing, no scope was entered, and no write was asked the demo’s limits`);
    // A streamed answer's reader is handed back as it was given.
    const pull = () => {};
    assert.equal(keepScope(pull), pull, name);
    assert.equal(sandboxOver(), null);
    assert.equal(sandboxId(), null);
  }
});

test('on the demo the same requests run as the visitor’s own sample', async () => {
  await lock();
  const before = { entered: scopeEntered(), looked: gateLooked() };
  const c = new Client();
  assert.equal((await bareSample(c, db)).status, 201);
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.org.env, 'demo');
  assert.equal(me.json.org.name, me.json.workspace.name, 'the sample’s own name, not the server’s');
  assert.ok(scopeEntered() > before.entered);
  assert.ok(gateLooked() > before.looked);
  // No sign-in: the gate looks at nothing, and no sample is in scope.
  const looked = gateLooked();
  const setup = await new Client().get('/api/auth/setup');
  assert.equal(setup.json.org.name, null, 'the server’s own neutral answer, never somebody’s sample');
  assert.ok(!('demo' in setup.json.org));
  assert.equal(gateLooked(), looked);
});

test('"this is the demo": every account on the demo is a demo account; elsewhere only the one named', async () => {
  await lock();
  assert.equal(onDemo(), true);
  assert.equal(isDemoAccount('manager-1@demo.invalid'), true);
  assert.equal(isDemoAccount(''), false);
  assert.equal(await isDemoUser(db, '00000000-0000-4000-8000-000000000001'), true);
  assert.equal(await isDemoUser(db, null), false);
  await elsewhere('production');
  assert.equal(onDemo(), false);
  assert.equal(isDemoAccount('manager-1@demo.invalid'), false);
  assert.equal(await isDemoUser(db, '00000000-0000-4000-8000-000000000001'), false);
  await elsewhere('staging');
  assert.equal(onDemo(), true, 'staging’s one demo account');
  assert.equal(isDemoAccount('demo@base.win'), true);
  assert.equal(isDemoAccount('manager-1@demo.invalid'), false);
});
